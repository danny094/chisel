# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Placing generated assets."""

import bpy
from mathutils import Vector

from .base import r3, tri_count, world_bbox

def adopt_generated(names, base_name, location=None, source_image=None):
    """Rename freshly imported objects and move them to `location` (ground point)."""
    objs = [bpy.data.objects[n] for n in names if n in bpy.data.objects]
    roots = [o for o in objs if o.parent is None or o.parent not in objs]
    meshes = [o for o in objs if o.type == "MESH"]
    for i, o in enumerate(meshes):
        o.name = base_name if len(meshes) == 1 else f"{base_name}_{i + 1}"
        if source_image:
            o["chisel_source_image"] = source_image  # texture_project uses it by default
    if location is not None:
        for o in roots:
            o.location = o.location + Vector(location)
    bpy.context.view_layer.update()
    lo, hi = world_bbox(meshes)
    return {"objects": [o.name for o in meshes], "size": r3(hi - lo, 3),
            "verts": sum(len(o.data.vertices) for o in meshes), "tris": sum(tri_count(o.data) for o in meshes)}
