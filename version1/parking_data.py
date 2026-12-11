import math
from datetime import datetime

def timestamp(value):
    if not isinstance(value, str):
        raise ValueError("Invalid time")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Missing timezone")
    return parsed


def normalize_spaces(rows):
    if not isinstance(rows, list):
        raise ValueError("Invalid parking data")
    spaces = []
    ids, labels, positions = set(), set(), set()
    for row in rows:
        identifier, x, y = row["id"], row["map_x"], row["map_y"]
        label, occupied = row["label"], row["occupied"]
        rate = row["hourly_rate"]
        if any(type(value) is not int for value in (identifier, x, y)):
            raise ValueError("Invalid parking coordinates")
        if identifier < 1 or not 1 <= x <= 6 or not 1 <= y <= 99:
            raise ValueError("Invalid parking coordinates")
        if not isinstance(label, str) or not 1 <= len(label.strip()) <= 10:
            raise ValueError("Invalid parking label")
        label = label.strip()
        if type(occupied) is not bool or isinstance(rate, bool):
            raise ValueError("Invalid parking state")
        rate = float(rate)
        if not math.isfinite(rate) or not 0 <= rate <= 999999.99:
            raise ValueError("Invalid parking rate")
        if identifier in ids or label in labels or (x, y) in positions:
            raise ValueError("Duplicate parking space")
        ids.add(identifier)
        labels.add(label)
        positions.add((x, y))
        spaces.append({"id": identifier, "label": label, "occupied": occupied,
                       "hourly_rate": rate, "map_x": x, "map_y": y})
    return sorted(spaces, key=lambda space: (space["map_y"], space["map_x"]))


def normalize_parking_map(rows):
    spaces = normalize_spaces(rows)
    rows_by_id = {row["id"]: row for row in rows}
    for space in spaces:
        row = rows_by_id[space["id"]]
        reserved = row.get("reserved", False)
        if type(reserved) is not bool:
            raise ValueError("Invalid reservation state")
        ends_at = row.get("reserved_until") if reserved else None
        if reserved:
            timestamp(ends_at)
        space.update(reserved=reserved, reserved_until=ends_at)
    return spaces


def read_parking_map(client, admin_secret=None):
    name = "smart_parking_admin_map" if admin_secret else "smart_parking_map"
    params = {"p_server_key": admin_secret} if admin_secret else {}
    return normalize_parking_map(client.rpc(name, params).execute().data)
