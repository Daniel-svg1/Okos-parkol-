import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import httpx
from postgrest.exceptions import APIError
from supabase_auth.errors import AuthApiError

from app import app


class WalletTests(unittest.TestCase):
    def setUp(self):
        self.settings = {key: app.config.get(key) for key in ("TESTING", "SECRET_KEY")}
        self.addCleanup(lambda: app.config.update(self.settings))
        app.config.update(TESTING=True, SECRET_KEY="wallet-tests-only")
        self.browser = app.test_client()
        self.client = Mock()
        self.client.auth.get_user.return_value = SimpleNamespace(user=SimpleNamespace(id="signed-in-user"))
        self.factory = patch("app.supabase_client", return_value=self.client)
        self.factory.start()
        self.addCleanup(self.factory.stop)
        self.identifier = "00000000-0000-4000-8000-000000000001"
        self.wallet = {"balance": "12.50", "transactions": [{"id": self.identifier, "kind": "top_up",
            "amount": "12.50", "status": "paid", "paid_at": "2026-11-15T10:00:00Z",
            "refunded_at": None, "label": None, "user_id": "do-not-expose-owner"}]}
        self.client.rpc.return_value.execute.return_value = SimpleNamespace(data=self.wallet)

    def login(self):
        with self.browser.session_transaction() as current:
            current.update(access_token="access", refresh_token="refresh", csrf_token="wallet-csrf")

    def post(self, path="/api/wallet/top-up", **values):
        with self.browser.session_transaction() as current:
            current.setdefault("csrf_token", "wallet-csrf")
            token = current["csrf_token"]
        return self.browser.post(path, data={"csrf_token": token, **values})

    def test_wallet_and_top_up_require_a_user_login(self):
        self.assertEqual(self.browser.get("/api/wallet").status_code, 401)
        self.assertEqual(self.post(amount="10", request_id=self.identifier).status_code, 401)
        self.client.rpc.assert_not_called()

    def test_admin_pin_does_not_grant_access_to_a_wallet(self):
        with self.browser.session_transaction() as current:
            current["admin_expires_at"] = 9999999999
        self.assertEqual(self.browser.get("/api/wallet").status_code, 401)
        self.client.rpc.assert_not_called()

    def test_wallet_reads_own_data_with_user_token_and_hides_extra_fields(self):
        self.login()
        response = self.browser.get("/api/wallet")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["balance"], "12.50")
        self.assertNotIn(b"do-not-expose-owner", response.data)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.client.rpc.assert_called_once_with("smart_parking_wallet_overview", {})
        self.client.postgrest.auth.assert_called_with("access")

    def test_top_up_accepts_comma_and_ignores_forged_owner_or_balance(self):
        self.login()
        self.client.rpc.return_value.execute.return_value = SimpleNamespace(data={"balance": "25.00"})
        response = self.post(amount="12,50", request_id=self.identifier, user_id="other-person", balance="999999")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"ok": True, "balance": "25.00"})
        self.client.rpc.assert_called_once_with("smart_parking_wallet_top_up", {
            "p_amount": "12.50", "p_request_id": self.identifier})
        self.client.postgrest.auth.assert_called_with("access")

    def test_invalid_amounts_never_reach_the_database(self):
        self.login()
        for value in ("0", "-1", "NaN", "Infinity", "1e2", "1.001", "1000000.01", "", "<script>"):
            with self.subTest(value=value):
                self.assertEqual(self.post(amount=value, request_id=self.identifier).status_code, 400)
        self.client.rpc.assert_not_called()

    def test_request_id_is_required_and_checked(self):
        self.login()
        for value in ("", "not-a-uuid"):
            self.assertEqual(self.post(amount="10", request_id=value).status_code, 400)
        self.assertEqual(self.post(amount="10").status_code, 400)
        self.client.rpc.assert_not_called()

    def test_top_up_requires_csrf(self):
        self.login()
        response = self.browser.post("/api/wallet/top-up", data={"amount": "10", "request_id": self.identifier})
        self.assertEqual(response.status_code, 400)
        self.client.rpc.assert_not_called()

    def test_rejected_top_up_has_a_money_message(self):
        self.login()
        self.client.rpc.return_value.execute.side_effect = APIError({"code": "PT400", "message": "private details"})
        response = self.post(amount="10", request_id=self.identifier)
        self.assertEqual(response.status_code, 400)
        self.assertIn("money addition", response.json["error"])
        self.assertNotIn(b"private details", response.data)

    def test_insufficient_balance_is_reported_without_success_or_booking_id(self):
        self.login()
        self.client.rpc.return_value.execute.side_effect = APIError({"code": "PT402", "message": "private details"})
        response = self.post("/api/bookings", space_id="1", date="2026-11-15", start_time="17:00", end_time="18:00")
        self.assertEqual(response.status_code, 402)
        self.assertEqual(response.json["code"], "insufficient_balance")
        self.assertNotIn("booking_id", response.json)
        self.assertNotIn("ok", response.json)
        self.assertNotIn(b"private details", response.data)

    def test_invalid_balance_never_reaches_the_browser(self):
        self.login()
        for value in ("NaN", "Infinity", "-1", "0.001", True):
            with self.subTest(value=value):
                self.wallet["balance"] = value
                self.assertEqual(self.browser.get("/api/wallet").status_code, 503)

    def test_refunded_transaction_is_returned(self):
        self.login()
        self.wallet["transactions"][0].update(kind="booking", status="refunded",
            refunded_at="2026-11-15T11:00:00Z", label="A1")
        response = self.browser.get("/api/wallet")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["transactions"][0]["status"], "refunded")

    def test_outage_preserves_session_and_does_not_report_success(self):
        self.login()
        self.client.rpc.return_value.execute.side_effect = httpx.ConnectError("private endpoint")
        response = self.post(amount="10", request_id=self.identifier)
        self.assertEqual(response.status_code, 503)
        self.assertNotIn(b"private endpoint", response.data)
        self.assertNotIn("ok", response.json)
        with self.browser.session_transaction() as current:
            self.assertEqual(current["access_token"], "access")

    def test_invalid_user_loses_wallet_access(self):
        self.login()
        self.client.auth.get_user.side_effect = AuthApiError("Expired", 401, "bad_jwt")
        self.client.auth.refresh_session.side_effect = AuthApiError("Invalid", 400, "refresh_token_not_found")
        self.assertEqual(self.browser.get("/api/wallet").status_code, 401)
        self.client.rpc.assert_not_called()

    def test_wallet_controls_only_render_for_signed_in_user_pages(self):
        self.login()
        self.assertIn(b'id="wallet-button"', self.browser.get("/inside").data)
        self.assertIn(b'id="wallet-topup-form"', self.browser.get("/booking").data)
        self.assertNotIn(b'id="wallet-button"', self.browser.get("/preview").data)


if __name__ == "__main__":
    unittest.main()
