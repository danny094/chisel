# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Reference images as planes behind the model."""

import math

import bpy
from mathutils import Vector

from .base import ToolError, mesh_objects, r3, scene, world_bbox

REF_COLLECTION = "Chisel Referenzen"


REF_PLACEMENT = {  # view -> (euler degrees, which bbox side the image sits behind)
    "front": ((90, 0, 0), ("y", "hi")),
    "back": ((90, 0, 180), ("y", "lo")),
    "side": ((90, 0, 90), ("x", "lo")),
    "left": ((90, 0, -90), ("x", "hi")),
    "top": ((0, 0, 0), ("z", "lo")),
}


def reference_prepare(project, rid, source, max_size=1024):
    """Load any supported image, scale to max_size and store as references/<rid>.png."""
    img = bpy.data.images.load(str(source), check_existing=False)
    try:
        w, h = img.size
        if not w or not h:
            raise ToolError("Image could not be read")
        scale = min(1.0, max_size / max(w, h))
        if scale < 1.0:
            img.scale(max(1, int(w * scale)), max(1, int(h * scale)))
        out = project.references_dir / f"{rid}.png"
        img.filepath_raw = str(out)
        img.file_format = "PNG"
        img.save()
        return out, list(img.size)
    finally:
        bpy.data.images.remove(img)


def reference_pixels(path):
    """The stored reference picture as an (H, W, 4) uint8 array, top row first (for refparts, which has no PIL)."""
    import numpy as np

    img = bpy.data.images.load(str(path), check_existing=False)
    try:
        w, h = img.size
        if not w or not h:
            raise ToolError("Image could not be read")
        buf = np.empty(w * h * 4, np.float32)
        img.pixels.foreach_get(buf)
        return (buf.reshape(h, w, 4)[::-1] * 255 + 0.5).clip(0, 255).astype(np.uint8)
    finally:
        bpy.data.images.remove(img)


def _ref_collection():
    coll = bpy.data.collections.get(REF_COLLECTION)
    if coll is None:
        coll = bpy.data.collections.new(REF_COLLECTION)
        coll.hide_render = True
    if coll.name not in scene().collection.children:
        scene().collection.children.link(coll)
    return coll


def reference_place(project, ref):
    """Show a view reference in Blender as an axis-aligned image empty behind the model."""
    reference_unplace(ref["id"])
    view = ref.get("view")
    if view not in REF_PLACEMENT:
        return None
    path = project.reference_file(ref["id"])
    if path is None:
        return None
    objs = mesh_objects()
    lo, hi = world_bbox(objs) if objs else (Vector((-1, -1, 0)), Vector((1, 1, 2)))
    center = (lo + hi) / 2
    size = max(max(hi - lo) * 1.25, 1.0)
    euler, (axis, side) = REF_PLACEMENT[view]
    loc = center.copy()
    gap = size * 0.15
    idx = "xyz".index(axis)
    loc[idx] = (hi[idx] + gap) if side == "hi" else (lo[idx] - gap)
    image = bpy.data.images.load(str(path), check_existing=True)
    empty = bpy.data.objects.new(f"Ref_{ref['id']}_{view}", None)
    empty.empty_display_type = "IMAGE"
    empty.data = image
    empty.empty_display_size = size
    empty.location = loc
    empty.rotation_euler = [math.radians(a) for a in euler]
    empty.color[3] = 0.5
    for attr, value in (("use_empty_image_alpha", True), ("show_empty_image_only_axis_aligned", True),
                        ("empty_image_depth", "BACK"), ("hide_select", True)):
        try:
            setattr(empty, attr, value)
        except (AttributeError, TypeError):
            pass
    empty.hide_render = True
    empty["chisel_reference"] = ref["id"]
    _ref_collection().objects.link(empty)
    return {"object": empty.name, "location": r3(loc, 3), "size": round(size, 3), "euler": list(euler)}


def reference_unplace(rid):
    for obj in list(bpy.data.objects):
        if obj.get("chisel_reference") == rid:
            image = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if image is not None and image.users == 0:
                bpy.data.images.remove(image)
