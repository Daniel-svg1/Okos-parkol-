import os

from flask import current_app, request


DEMO_NAMES = {"fel1": "fel 1", "fel2": "fel 2", "tanar1": "tanar1", "tanar2": "tanar 2"}


def demo_enabled():
    return (current_app.config["LOCAL_DEMO"]
            and request.remote_addr == "127.0.0.1"
            and request.host.split(":", 1)[0] in {"127.0.0.1", "localhost"}
            and not request.headers.get("X-Forwarded-For")
            and not request.headers.get("Forwarded"))


def demo_credentials(alias):
    prefix = f"DEMO_{alias.upper()}"
    email = os.getenv(f"{prefix}_EMAIL")
    password = os.getenv(f"{prefix}_PASSWORD")
    if email and password:
        return {"email": email, "password": password}
    return None
