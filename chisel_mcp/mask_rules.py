# SPDX-License-Identifier: AGPL-3.0-or-later
"""Validate the explicit face and edge domains stored with a mask."""


def checked_rules(value, faces):
    if not value:
        return None
    if not isinstance(value, dict) or value.keys() - {"free", "planes", "lines"}:
        raise ValueError("Invalid mask form rules")
    edges = {tuple(sorted((a, face[(i + 1) % len(face)])))
             for face in faces for i, a in enumerate(face)}

    def group(items, limit=None):
        if not isinstance(items, list) or not all(type(i) is int and i >= 0 for i in items):
            raise ValueError("Expected a list of element indices")
        if len(set(items)) != len(items) or (limit is not None and any(i >= limit for i in items)):
            raise ValueError("Duplicate or unknown mask element")
        return items[:]

    free = group(value.get("free", []), len(faces))
    planes, lines = [], []
    seen = set()
    for name in ("planes", "lines"):
        if not isinstance(value.get(name, []), list):
            raise ValueError("Expected groups of mask elements")
    for patch in value.get("planes", []):
        ids = group(patch, len(faces))
        if not ids or seen.intersection(ids):
            raise ValueError("Overlapping or empty plane regions")
        planes.append(ids)
        seen.update(ids)
    for chain in value.get("lines", []):
        ids = group(chain)
        if len(ids) < 2 or any(tuple(sorted(pair)) not in edges for pair in zip(ids, ids[1:])):
            raise ValueError("Straight chain contains a missing edge")
        lines.append(ids)
    return {"free": free, "planes": planes, "lines": lines} if free or planes or lines else None
