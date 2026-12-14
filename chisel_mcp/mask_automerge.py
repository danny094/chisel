# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Read-only weld plan for a confirmed viewer transform, evaluated on the Blender main thread."""
import math

import bmesh
import bpy

from .mask_objects import MASK_KEY


def plan(project, body):
    mask = project.mask(body.get("id"))
    if not mask:
        raise ValueError("Das Kontrollgitter ist nicht mehr vorhanden.")
    scene = bpy.context.scene
    objects = [obj for obj in scene.objects if obj.get(MASK_KEY) == mask["id"]]
    # Only the managed local-to-world frame is expected. Reject external transforms.
    from mathutils import Matrix
    expected = Matrix.Translation(mask.get("object_origin", (0, 0, 0)))
    if mask.get("object_rotation"):
        from mathutils import Quaternion
        expected = expected @ Quaternion(mask["object_rotation"]).to_matrix().to_4x4()
    if len(objects) != 1 or objects[0].type != "MESH" or objects[0].matrix_world != expected:
        raise ValueError("Kein eindeutiges Kontrollgitter im Viewer-Koordinatenraum. "
                         "Automatisch verbinden ausschalten oder die Gittertransformation prüfen.")
    points = body.get("verts")
    if not isinstance(points, list) or not 0 < len(points) <= project.MAX_MASK_VERTS:
        raise ValueError("Ungültige Punktliste.")

    def indices(key):
        values = body.get(key)
        if not isinstance(values, list) or not all(type(i) is int and 0 <= i < len(points) for i in values):
            raise ValueError("Ungültige Punktindizes.")
        return set(values)

    moving = indices("moving")
    protected = indices("protected").union(mask.get("cut_verts", ()))
    threshold = scene.tool_settings.double_threshold
    bm = bmesh.new()
    try:
        original = {}
        keep = []
        for i, point in enumerate(points):
            if not isinstance(point, list) or len(point) != 3 or not all(
                    isinstance(c, (int, float)) and math.isfinite(c) for c in point):
                raise ValueError("Ungültige Punktkoordinaten.")
            if i in protected:
                continue
            vert = bm.verts.new(point)
            original[vert] = i
            if i not in moving:
                keep.append(vert)
        if not moving - protected:
            return {"pairs": [], "threshold": threshold}
        pairs = bmesh.ops.find_doubles(bm, verts=list(bm.verts), keep_verts=keep, dist=threshold)["targetmap"]
        return {"pairs": [[original[a], original[b]] for a, b in pairs.items()], "threshold": threshold}
    finally:
        bm.free()
