# SPDX-License-Identifier: AGPL-3.0-or-later
"""Viewer-only alignment of project references. Never place Blender objects."""
import math

from . import references

VIEWS = ("front", "side", "back", "top", "bottom")


def number(n, lo, hi):
    return type(n) in (float, int) and lo <= n <= hi and math.isfinite(n)


def validate(data):
    if not isinstance(data, dict) or not isinstance(data.get("slots"), dict):
        raise ValueError("Invalid reference layout")
    slots = {}
    for key, src in data["slots"].items():
        if key not in VIEWS or not isinstance(src, dict):
            raise ValueError("Invalid reference view")
        a, b = src.get("a"), src.get("b")
        if not all(isinstance(pt, list) and len(pt) == 2 and all(number(v, 0, 1) for v in pt)
                   for pt in (a, b)):
            raise ValueError("Set both reference points")
        if (b[0] - a[0] if key in ("top", "bottom") else a[1] - b[1]) < .001:
            raise ValueError("Check the direction and distance of the reference points")
        if not (number(src.get("opacity"), 0, 1) and isinstance(src.get("visible"), bool)
                and isinstance(src.get("locked"), bool) and isinstance(src.get("id"), str)):
            raise ValueError("Invalid reference settings")
        slots[key] = {k: src[k] for k in ("id", "a", "b", "opacity", "visible", "locked")}
    height, width = data.get("height"), data.get("width")
    if any(n is not None and not number(n, .001, 1e8) for n in (height, width)):
        raise ValueError("Invalid reference size")
    if width is None and ("top" in slots or "bottom" in slots):
        raise ValueError("Width in mm required")
    return dict(slots=slots, height=height, width=width)


def commit(app, body):
    project = app.project
    if not isinstance(body, dict) or body.get("scope") != project.reference_scope:
        raise RuntimeError("Project changed")
    layout = validate(body.get("layout"))
    rev = body.get("revision")
    uploads = body.get("uploads", {})
    if not isinstance(uploads, dict) or set(uploads) != {k for k, s in layout["slots"].items() if not s["id"]}:
        raise ValueError("Check the attached pictures")
    new = []
    try:
        for view, file in uploads.items():
            if not isinstance(file, dict) or not isinstance(file.get("name"), str):
                raise ValueError("Invalid reference")
            meta = references.prepare(project, references.decode(file.get("data")), file["name"], None, None, "user")
            new.append(meta)
            layout["slots"][view]["id"] = meta["id"]
        if app.project is not project:
            raise RuntimeError("Project changed")
        project.save_reference_layout(layout, rev, new)
    except Exception:
        for meta in new:
            for suffix in (".png", "_orig.png", "_orig.jpg", "_orig.webp"):
                (project.references_dir / (meta["id"] + suffix)).unlink(missing_ok=True)
        raise
    return layout
