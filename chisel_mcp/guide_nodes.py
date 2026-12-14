# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Explicit guide junctions. Only the position is shared, in Blender world coordinates."""

from uuid import uuid4


def connect_start(guides, new, anchor):
    if not isinstance(anchor, dict):
        raise ValueError("Invalid guide endpoint.")
    source = next((g for g in guides if g["id"] == anchor.get("guide")), None)
    at = anchor.get("index")
    if (not source or source["closed"] or source.get("locked") or type(at) is not int
            or at not in (0, len(source["points"]) - 1)):
        raise ValueError("The guide endpoint is no longer available.")
    point = source["points"][at]
    if anchor.get("position") != point["p"]:
        raise ValueError("The guide endpoint moved. Please pick it again.")
    node = point.get("node") or uuid4().hex
    point["node"] = node
    new["points"][0].update(node=node, p=point["p"][:])


def update_points(guides, old, new, changes):
    """Validate first; the caller operates on private copies under the project lock."""
    before = old["points"]
    after = new["points"]
    if "expected" in changes and changes["expected"] != before:
        raise ValueError("Guide points changed. Reload and try again.")
    if old.get("locked"):
        raise ValueError("The guide is locked.")
    previous = before
    if len(before) != len(after):
        removed = changes.get("removed")
        inserted = changes.get("inserted")
        if type(removed) is int and 0 <= removed < len(before) and len(before) == len(after) + 1:
            previous = before[:removed] + before[removed + 1:]
        elif type(inserted) is int and 0 <= inserted < len(after) and len(after) == len(before) + 1:
            # a new point (double click on the line): it has no node; the others keep theirs
            previous = before[:inserted] + [{}] + before[inserted:]
        elif any(p.get("node") for p in before):
            raise ValueError("Cannot identify the remaining connected endpoints.")
        else:
            return
    moved = {}
    for was, now in zip(previous, after):
        node = was.get("node")
        if node:
            now["node"] = node
            if was["p"] != now["p"]:
                moved[node] = now["p"]
    if not moved:
        return
    for guide in guides:
        if guide["id"] == old["id"]:
            continue
        for point in guide["points"]:
            if point.get("node") in moved:
                if guide.get("locked"):
                    raise ValueError("A connected guide is locked.")
                point["p"] = moved[point["node"]][:]
