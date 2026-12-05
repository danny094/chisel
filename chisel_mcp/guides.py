# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Guide lines (Full Mode): the person draws lines on the model, like guides in Illustrator, to mark the intended
form where a generated model is washed out (edges, contours, the middle line, borders between parts).

They are global, not tied to an origin folder. Stored per project in state.json under "guides"; points in Blender
world coordinates. A point may be "smooth" (the line runs as a curve through it) or a corner. "surface": the line
runs through its points and over the high spots of the form between them (dents are bridged); "free": straight through space (the surface there is wrong). "mirror": the
line is meant on both sides of X = 0. Nothing is created in Blender; agents read them with guides_list.
"""

from copy import deepcopy

from .guide_nodes import connect_start, update_points

import math
import re
import time

MAX_GUIDES = 200
MAX_POINTS = 500
DEFAULT_COLOR = "#F5B041"
HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%S")


def _check_points(points):
    if not isinstance(points, list) or not 2 <= len(points) <= MAX_POINTS:
        raise ValueError(f"points: 2 to {MAX_POINTS} points [x, y, z] or {{p: [x, y, z], smooth}}")
    out = []
    for raw in points:
        p, smooth = (raw.get("p"), bool(raw.get("smooth"))) if isinstance(raw, dict) else (raw, False)
        if not (isinstance(p, list) and len(p) == 3 and all(isinstance(c, (int, float)) and math.isfinite(c) for c in p)):
            raise ValueError("points: every point needs three numbers [x, y, z]")
        out.append({"p": [round(float(c), 5) for c in p], "smooth": smooth})
    return out


def _check_name(name):
    name = str(name or "").strip()
    if not name:
        raise ValueError("The line needs a name.")
    if len(name) > 40:
        raise ValueError("The name is too long (at most 40 characters).")
    return name


def _clean(changes, old=None):
    new = dict(old or {})
    if "name" in changes or old is None:
        new["name"] = _check_name(changes.get("name"))
    if "points" in changes or old is None:
        new["points"] = _check_points(changes.get("points"))
    for key in ("closed", "mirror", "locked"):
        if key in changes or old is None:
            new[key] = bool(changes.get(key, False))
    if "color" in changes or old is None:
        color = str(changes.get("color") or DEFAULT_COLOR).strip()
        if not HEX.match(color):
            raise ValueError("color: '#RRGGBB'")
        new["color"] = color.upper()
    if "mode" in changes or old is None:
        mode = changes.get("mode", "surface")
        if mode not in ("surface", "free"):
            raise ValueError("mode: 'surface' or 'free'")
        new["mode"] = mode
    if new["closed"] and len(new["points"]) < 3:
        raise ValueError("A closed line needs at least 3 points.")
    return new


# ------------------------------------------------------------------ storage
def all_guides(project):
    with project._lock:
        return [dict(g) for g in project.state.get("guides", [])]


def _commit(project, guides, next_id=None):
    state = project.state
    old_guides = state.get("guides", [])
    old_id = state.get("next_guide", 1)
    state["guides"] = guides
    if next_id is not None:
        state["next_guide"] = next_id
    try:
        project._save()
    except Exception:
        state.update(guides=old_guides, next_guide=old_id)
        raise


def add(project, data):
    with project._lock:
        guides = deepcopy(project.state.get("guides", []))
        if len(guides) >= MAX_GUIDES:
            raise ValueError(f"At most {MAX_GUIDES} lines per project.")
        guide = _clean(data)
        next_id = project.state.get("next_guide", 1)
        guide["id"] = "g%04d" % next_id
        guide["created"] = _now()
        if "anchor" in data:
            connect_start(guides, guide, data["anchor"])
        guides.append(guide)
        _commit(project, guides, next_id + 1)
    project.events.publish("guides", {"id": guide["id"]})
    return dict(guide)


def update(project, gid, changes):
    if not isinstance(changes, dict):
        raise ValueError("Body must be a JSON object")
    with project._lock:
        guides = deepcopy(project.state.get("guides", []))
        guide = next((g for g in guides if g["id"] == gid), None)
        if guide is None:
            return None
        new = _clean(changes, guide)
        if "points" in changes:
            update_points(guides, guide, new, changes)
        guide.update(new)
        guide["changed"] = _now()
        _commit(project, guides)
    project.events.publish("guides", {"id": gid})
    return dict(guide)


def delete(project, gid):
    with project._lock:
        guides = project.state.get("guides", [])
        keep = [g for g in guides if g["id"] != gid]
        if len(keep) == len(guides):
            return False
        project.state["guides"] = keep
        project._save()
    project.events.publish("guides", {"deleted": gid})
    return True


# ------------------------------------------------------------------ agents
def _length(points, closed):
    pts = [p["p"] for p in points] + ([points[0]["p"]] if closed else [])
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))


def describe(project, geometry=True):
    """guides_list: what the person marked, with bounds and length so an agent can use it without the points"""
    out = []
    for g in all_guides(project):
        xs, ys, zs = zip(*(p["p"] for p in g["points"]))
        item = {"id": g["id"], "name": g["name"], "color": g.get("color", DEFAULT_COLOR), "points": len(g["points"]), "closed": g["closed"],
                "mirror": g["mirror"], "mode": g["mode"], "length_m": round(_length(g["points"], g["closed"]), 4),
                "bounds_m": {"min": [round(min(c), 4) for c in (xs, ys, zs)],
                             "max": [round(max(c), 4) for c in (xs, ys, zs)]}}
        if geometry:
            item["polyline"] = [p["p"] for p in g["points"]]
            item["smooth"] = [i for i, p in enumerate(g["points"]) if p["smooth"]]
        out.append(item)
    return {"guides": out, "count": len(out),
            "note": ("The person's guide lines (Full Mode): the intended form where the model may be washed out - "
                     "edges, contours, middle lines, borders. Points in Blender world meters. mode 'surface' = the "
                     "line runs through the points and over the high spots between them (dents bridged), 'free' = straight through space (the surface there "
                     "is wrong). mirror = meant on both sides of X = 0 (only one side is stored). smooth = indices "
                     "where the line runs as a curve. Read-only for agents; follow them when shaping.")}


# ------------------------------------------------------------------ HTTP (viewer)
def route(handler, method, path, body=None):
    """/api/guides for the viewer; returns False when the path is not ours"""
    project = handler.app.project
    if path == "/api/guides":
        if method == "GET":
            return handler._send(200, {"guides": all_guides(project)}) or True
        if method == "POST":
            try:
                return handler._send(201, add(project, body or {})) or True
            except ValueError as error:
                return handler._error(400, str(error)) or True
    match = re.fullmatch(r"/api/guides/(g\d{4})", path)
    if not match:
        return False
    gid = match.group(1)
    if method == "POST":
        try:
            guide = update(project, gid, body)
        except ValueError as error:
            return handler._error(400, str(error)) or True
        return (handler._send(200, guide) if guide else handler._error(404, "Not found")) or True
    if method == "DELETE":
        return (handler._send(200, {"deleted": gid}) if delete(project, gid) else handler._error(404, "Not found")) or True
    return False
