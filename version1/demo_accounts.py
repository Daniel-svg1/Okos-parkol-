import sqlite3
from contextlib import closing
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from uuid import uuid4
from zoneinfo import ZoneInfo

from flask import current_app, request, session
from postgrest.exceptions import APIError

from parking_data import preview_spaces


DEMO_NAMES = ("fel 1", "fel 2", "tanar1", "tanar 2")
TIMEZONE = "Europe/Bucharest"
BALANCE_LIMIT = 100_000_000_000_000


def demo_enabled():
    return (current_app.config["LOCAL_DEMO"]
            and request.remote_addr == "127.0.0.1"
            and request.host.split(":", 1)[0] in {"127.0.0.1", "localhost"}
            and not request.headers.get("X-Forwarded-For")
            and not request.headers.get("Forwarded"))


def demo_user():
    name = session.get("demo_user")
    return name if name in DEMO_NAMES and demo_enabled() else None


def reject(code):
    raise APIError({"code": code, "message": "Demo parking request rejected"})


def balance(db, name):
    return db.execute("select balance from demo_users where name = ?", (name,)).fetchone()["balance"]


def money(cents):
    return f"{Decimal(cents) / 100:.2f}"


def top_up(db, name, params):
    amount = int(Decimal(params["p_amount"]) * 100)
    request_id = params["p_request_id"]
    previous = db.execute(
        "select amount from demo_topups where name = ? and request_id = ?", (name, request_id)
    ).fetchone()
    if previous:
        if previous["amount"] != amount:
            reject("PT400")
    else:
        if balance(db, name) + amount >= BALANCE_LIMIT:
            reject("PT400")
        db.execute("insert into demo_topups values (?, ?, ?)", (name, request_id, amount))
        db.execute("update demo_users set balance = balance + ? where name = ?", (amount, name))
    return {"balance": money(balance(db, name))}


def schedule(db, name, spaces, now, zone):
    intervals = [dict(row) for row in db.execute(
        "select parking_space_id, start_time, end_time from demo_bookings "
        "where status = 'confirmed' and end_time > ? order by start_time", (now.isoformat(),)
    )]
    for slot in spaces:
        for interval in intervals:
            if interval["parking_space_id"] == slot["id"] and interval["start_time"] <= now.isoformat():
                slot.update(reserved=True, reserved_until=interval["end_time"])
                break
    bookings = [dict(row) for row in db.execute(
        "select id, parking_space_id, start_time, end_time, actual_start, actual_end, status, "
        "hourly_rate, price / 100.0 as estimated_total from demo_bookings "
        "where name = ? order by start_time", (name,)
    )]
    return {"spaces": spaces, "intervals": intervals, "bookings": bookings,
            "server_time": now.isoformat(), "schedule_date": now.astimezone(zone).date().isoformat(),
            "timezone": TIMEZONE, "source": "local_demo"}


def reserve(db, name, spaces, now, zone, params):
    slot = next((slot for slot in spaces if slot["id"] == params["p_space_id"]), None)
    if slot is None:
        reject("PT404")
    day = now.astimezone(zone).date()
    if params["p_day"] != day.isoformat():
        reject("PT400")
    start = datetime.combine(day, time.fromisoformat(params["p_start"]), zone).astimezone(timezone.utc)
    if params["p_end"] == "24:00":
        end = datetime.combine(day + timedelta(days=1), time.min, zone).astimezone(timezone.utc)
    else:
        end = datetime.combine(day, time.fromisoformat(params["p_end"]), zone).astimezone(timezone.utc)
    if start < now.replace(second=0, microsecond=0) or end <= max(start, now):
        reject("PT400")
    start = max(start, now)
    overlap = db.execute(
        "select 1 from demo_bookings where parking_space_id = ? and status = 'confirmed' "
        "and start_time < ? and end_time > ?", (slot["id"], end.isoformat(), start.isoformat())
    ).fetchone()
    if overlap or (slot["occupied"] and start <= now):
        reject("PT409")

    rate = Decimal(str(slot["hourly_rate"]))
    seconds = Decimal(str((end - start).total_seconds()))
    price = int((rate * seconds * 100 / 3600).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    if price > balance(db, name):
        reject("PT402")
    booking_id = str(uuid4())
    db.execute(
        "insert into demo_bookings (id, name, parking_space_id, start_time, end_time, price, hourly_rate) "
        "values (?, ?, ?, ?, ?, ?, ?)",
        (booking_id, name, slot["id"], start.isoformat(), end.isoformat(), price, float(rate)),
    )
    db.execute("update demo_users set balance = balance - ? where name = ?", (price, name))
    return {"booking_id": booking_id}


def change_booking(db, name, now, params):
    booking_id = params["p_booking_id"]
    row = db.execute("select * from demo_bookings where id = ? and name = ?", (booking_id, name)).fetchone()
    if row is None:
        reject("PT404")
    if row["status"] != "confirmed":
        reject("PT409")
    current = now.isoformat()
    action = params["p_action"]
    if action == "cancel":
        if row["start_time"] <= current:
            reject("PT409")
        db.execute("update demo_bookings set status = 'cancelled' where id = ?", (booking_id,))
        db.execute("update demo_users set balance = balance + ? where name = ?", (row["price"], name))
    else:
        if not row["start_time"] <= current < row["end_time"]:
            reject("PT409")
        if action == "start":
            db.execute("update demo_bookings set actual_start = coalesce(actual_start, ?) where id = ?",
                       (current, booking_id))
        if action == "finish":
            db.execute("update demo_bookings set status = 'completed', "
                       "actual_start = coalesce(actual_start, start_time), actual_end = ? where id = ?",
                       (current, booking_id))
    return {"booking_id": booking_id}


def demo_rpc(name, function, params):
    path = current_app.config["DEMO_DATABASE"]
    zone = ZoneInfo(TIMEZONE)
    try:
        spaces = preview_spaces(path)
        with closing(sqlite3.connect(path)) as db:
            db.row_factory = sqlite3.Row
            db.executescript("""
                create table if not exists demo_users (
                    name text primary key, balance integer not null default 0
                );
                create table if not exists demo_bookings (
                    id text primary key, name text not null, parking_space_id integer not null,
                    start_time text not null, end_time text not null,
                    actual_start text, actual_end text, status text not null default 'confirmed',
                    price integer not null, hourly_rate real not null
                );
                create table if not exists demo_topups (
                    name text not null, request_id text not null, amount integer not null,
                    primary key (name, request_id)
                );
            """)
            with db:
                db.execute("begin immediate")
                db.execute("insert or ignore into demo_users (name) values (?)", (name,))
                now = datetime.now(timezone.utc)
                if function == "smart_parking_user_schedule":
                    return schedule(db, name, spaces, now, zone)
                if function == "smart_parking_wallet_overview":
                    return {"balance": money(balance(db, name)), "transactions": []}
                if function == "smart_parking_wallet_top_up":
                    return top_up(db, name, params)
                if function == "smart_parking_user_action":
                    if params["p_action"] == "reserve":
                        return reserve(db, name, spaces, now, zone, params)
                    return change_booking(db, name, now, params)
                raise RuntimeError("Unknown demo operation")
    except sqlite3.Error as error:
        raise RuntimeError("Demo database unavailable") from error
