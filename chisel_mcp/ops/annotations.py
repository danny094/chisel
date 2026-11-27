# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""What lies under a viewer note (describe_point)."""

import contextlib

import bpy
from mathutils import Vector

from .base import mesh_objects, world_bbox

@contextlib.contextmanager
def rest_pose(obj):
    """Rigged meshes report closest points on the posed (walking) surface; clicks and paints use the rest pose."""
    rigs = [m.object for m in getattr(obj, "modifiers", []) if m.type == "ARMATURE" and m.object
            and m.object.data.pose_position != "REST"]
    for rig in rigs:
        rig.data.pose_position = "REST"
    if rigs:
        bpy.context.view_layer.update()
    try:
        yield
    finally:
        for rig in rigs:
            rig.data.pose_position = "POSE"
        if rigs:
            bpy.context.view_layer.update()


def describe_point(point):
    """Name the object and side of a picked point for the agent."""
    if not point:
        return {}
    p = Vector(point)
    best, best_d = None, None
    for o in mesh_objects():
        lo, hi = world_bbox([o])
        clamped = Vector((min(max(p.x, lo.x), hi.x), min(max(p.y, lo.y), hi.y), min(max(p.z, lo.z), hi.z)))
        d = (clamped - p).length
        if best is None or d < best_d:
            best, best_d = o, d
    if best is None:
        return {}
    lo, hi = world_bbox([best])
    size = hi - lo

    def word(value, low, high, names):
        if high - low < 1e-9:
            return names[1]
        t = (value - low) / (high - low)
        return names[0] if t < 0.33 else names[2] if t > 0.66 else names[1]

    side = [word(p.x, lo.x, hi.x, ("left", "center", "right")),
            word(p.z, lo.z, hi.z, ("bottom", "middle", "top")),
            word(p.y, lo.y, hi.y, ("front", "middle", "back"))]
    out = {
        "object": best.name,
        "where": " ".join(side),
        "suggested_radius": round(max(size.length * 0.12, 0.005), 4),
    }
    try:  # which material / part the click landed on (for paint_at)
        with rest_pose(best):
            ok, _, _, index = best.closest_point_on_mesh(best.matrix_world.inverted() @ p)
        if ok and index >= 0:
            poly = best.data.polygons[index]
            mat = best.data.materials[poly.material_index] if len(best.data.materials) else None
            if mat:
                out["material"] = mat.name
            from ..part_regions import parts_at
            names = {"body": "part", "colors": "color_part", "user": "painted_part"}
            out.update({names[k]: v for k, v in parts_at(best, index).items() if k in names})
    except Exception:  # noqa: BLE001 - context is a nice-to-have
        pass
    return out
