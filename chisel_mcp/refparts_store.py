# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Parts of a reference picture, stored with the reference (state.json) and as a tinted picture
(references/<rid>_parts.png) for the viewer. The work itself is in refparts; this module reads the picture
through Blender (no PIL here), keeps the result and shapes the answers for agents and the viewer.
"""

import base64
import time

from . import dispatch, refparts, refparts_alpha


def _ref(app, rid):
    ref = app.project.reference(rid)
    path = app.project.reference_file(rid)
    if ref is None or path is None:
        raise ValueError(f"Reference '{rid}' not found. Use references_list.")
    return ref, path


def _pixels(path):
    from . import blender_ops
    return dispatch.call(blender_ops.reference_pixels, path, timeout=60)


def _figure(app, rid, path, px):
    """The figure mask: BiRefNet where the person has it (kept per reference), else the colour rule."""
    mask, why = refparts_alpha.alpha(app, rid, path, px.shape[:2])
    if mask is not None:
        return mask > 127, "birefnet"
    return refparts.foreground(px), f"colour rule ({why})"


def overlay_file(project, rid):
    path = project.references_dir / f"{rid}_parts.png"
    return path if path.is_file() else None


def view(app, rid, kind=None):
    """The picture with a pixel ruler and the separate shapes Chisel found, plus the naming rules."""
    ref, path = _ref(app, rid)
    px = _pixels(path)
    fg, source = _figure(app, rid, path, px)
    figs = refparts.figures(fg)
    info = {
        "id": rid, "size": [int(px.shape[1]), int(px.shape[0])], "comment": ref.get("comment"), "silhouette": source,
        "shapes": [dict(f, n=i) for i, f in enumerate(figs, 1)],
        "guide": refparts.view_guide(kind),
        "next": "Call reference_parts_set with one entry per view (box = the whole figure or panel, view = "
                "front/side/back/...) and one box per part, in the pixels of this image. The numbered cyan boxes "
                "are shapes Chisel found on its own (touching figures can share one); use them as a start.",
    }
    if ref.get("parts"):
        info["stored"] = summary(ref["parts"])
    return info, base64.b64encode(refparts.png(refparts.grid(px, figs))).decode("ascii")


def store(app, rid, views, parts, kind=None, author="agent"):
    ref, path = _ref(app, rid)
    px = _pixels(path)
    fg, source = _figure(app, rid, path, px)
    result, labels, names = refparts.segment(px, views, parts, kind, fg=fg)
    result["silhouette"] = source
    picture = refparts.png(refparts.overlay(px, labels, names, result["views"]))
    (app.project.references_dir / f"{rid}_parts.png").write_bytes(picture)
    result.update(legend=refparts.legend(names), author=author, updated=time.strftime("%Y-%m-%dT%H:%M:%S"))
    app.project.update_reference(rid, parts=result)
    return result, base64.b64encode(picture).decode("ascii")


def clear(app, rid):
    ref, _ = _ref(app, rid)
    (app.project.references_dir / f"{rid}_parts.png").unlink(missing_ok=True)
    app.project.update_reference(rid, parts=None)
    return {"id": rid, "parts": None}


def summary(result, outlines=False):
    """What an agent reads back: views, parts with size and place, warnings; outlines only when asked."""
    keep = ("view", "label", "box", "px", "share", "centroid", "bbox", "far_side", "points")
    parts = [{k: p[k] for k in keep + (("outline",) if outlines else ()) if k in p} for p in result.get("parts", [])]
    return {"kind": result.get("kind"), "silhouette": result.get("silhouette"), "views": result.get("views", []), "parts": parts,
            "warnings": result.get("warnings", []), "legend": result.get("legend", {}),
            "author": result.get("author"), "updated": result.get("updated")}


def get(app, rid, outlines=False):
    ref, _ = _ref(app, rid)
    if not ref.get("parts"):
        return {"id": rid, "parts": None, "next": "No parts yet: reference_parts_view, then reference_parts_set."}
    return dict(summary(ref["parts"], outlines), id=rid)
