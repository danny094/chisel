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
    placed = None
    if location is not None:
        for o in roots:
            o.location = o.location + Vector(location)
    else:
        placed = _beside_existing(roots, meshes)
    bpy.context.view_layer.update()
    lo, hi = world_bbox(meshes)
    result = {"objects": [o.name for o in meshes], "size": r3(hi - lo, 3),
              "verts": sum(len(o.data.vertices) for o in meshes), "tris": sum(tri_count(o.data) for o in meshes)}
    if placed:
        result["placed_beside"] = placed
    return result


def _beside_existing(roots, meshes):
    """Without a location the import sits at the origin, on top of an earlier model. Move it to the right (+X)
    of everything already in the scene, with a small gap, same ground and depth line."""
    new = set(meshes)
    others = [o for o in bpy.context.scene.objects if o.type == "MESH" and o not in new and o.visible_get()]
    if not others or not meshes:
        return None
    bpy.context.view_layer.update()
    olo, ohi = world_bbox(others)
    nlo, nhi = world_bbox(meshes)
    gap = max(0.05, 0.15 * max((nhi - nlo).x, (ohi - olo).x))
    shift = Vector((ohi.x + gap - nlo.x, 0.0, 0.0))
    for o in roots:
        o.location = o.location + shift
    return {"next_to": sorted(o.name for o in others)[:5], "offset_x": round(shift.x, 3)}
