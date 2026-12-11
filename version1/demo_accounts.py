import os

from flask import current_app, request


DEMO_NAMES = {"fel1": "fel 1", "fel2": "fel 2", "tanar1": "tanar1", "tanar2": "tanar 2"}


PUBLIC_DEMO_PROJECT = "https://dvkltvswpchmukofsyvf.supabase.co"
PUBLIC_DEMO_EMAILS = {
    "fel1": "smart-parking-fel1-2a671ce80b@example.com",
    "fel2": "smart-parking-fel2-2a671ce80b@example.com",
    "tanar1": "smart-parking-tanar1-2a671ce80b@example.com",
    "tanar2": "smart-parking-tanar2-2a671ce80b@example.com",
}


def public_demo_password(alias):
    return f"SmartParking-Classroom!123-{alias}"


def demo_enabled():
    return (current_app.config["LOCAL_DEMO"]
            and request.remote_addr == "127.0.0.1"
            and request.host.split(":", 1)[0] in {"127.0.0.1", "localhost"}
            and not request.headers.get("X-Forwarded-For")
            and not request.headers.get("Forwarded"))


def demo_credentials(alias):
    if current_app.config["SUPABASE_URL"].rstrip("/") == PUBLIC_DEMO_PROJECT:
        return {"email": PUBLIC_DEMO_EMAILS[alias], "password": public_demo_password(alias)}

    prefix = f"DEMO_{alias.upper()}"
    email = os.getenv(f"{prefix}_EMAIL")
    password = os.getenv(f"{prefix}_PASSWORD")
    if email and password:
        return {"email": email, "password": password}
    return None
