# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Import and export of model files."""

from pathlib import Path

import bpy
from mathutils import Vector

from .base import ToolError, ensure_object_mode, op_ctx, r3, scene, world_bbox

IMPORTERS = {
    ".glb": lambda p: bpy.ops.import_scene.gltf(filepath=p),
    ".gltf": lambda p: bpy.ops.import_scene.gltf(filepath=p),
    ".obj": lambda p: bpy.ops.wm.obj_import(filepath=p),
    ".fbx": lambda p: bpy.ops.import_scene.fbx(filepath=p),
    ".stl": lambda p: bpy.ops.wm.stl_import(filepath=p),
    ".ply": lambda p: bpy.ops.wm.ply_import(filepath=p),
}


def file_import(path, normalize=None):
    ensure_object_mode()
    p = Path(path)
    if not p.is_file():
        raise ToolError(f"File not found: {path}")
    importer = IMPORTERS.get(p.suffix.lower())
    if importer is None:
        raise ToolError(f"Unsupported format {p.suffix}. Use {', '.join(IMPORTERS)}")
    before = set(bpy.data.objects)
    with op_ctx():
        importer(str(p))
    new = [o for o in bpy.data.objects if o not in before]
    if normalize and new:
        bpy.context.view_layer.update()
        meshes = [o for o in new if o.type == "MESH"] or new
        lo, hi = world_bbox(meshes)
        size = hi - lo
        height = normalize.get("height")
        factor = (float(height) / size.z) if height and size.z > 0 else 1.0
        roots = [o for o in new if o.parent is None or o.parent not in new]
        for o in roots:
            o.matrix_world = o.matrix_world.copy()
        pivot = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
        for o in roots:
            o.location = (o.location - pivot) * factor
            o.scale = o.scale * factor
            if not normalize.get("ground", True):
                o.location.z += pivot.z * factor
            if not normalize.get("center", True):
                o.location.x += pivot.x * factor
                o.location.y += pivot.y * factor
        bpy.context.view_layer.update()
    lo, hi = world_bbox([o for o in new if o.type == "MESH"])
    return {"imported": [o.name for o in new], "size": r3(hi - lo, 3)}


def file_export(project, filename, fmt="glb", objects=None):
    ensure_object_mode()
    stem = "".join(ch for ch in Path(filename).stem if ch.isalnum() or ch in "-_") or "export"
    fmt = fmt.lower()
    target = project.exports_dir / f"{stem}.{fmt}"
    selection = bool(objects)
    if selection:
        for o in scene().objects:
            o.select_set(o.name in objects)
    with op_ctx():
        if fmt == "glb":
            bpy.ops.export_scene.gltf(filepath=str(target), export_format="GLB", use_selection=selection,
                                      export_apply=True)
        elif fmt == "obj":
            bpy.ops.wm.obj_export(filepath=str(target), export_selected_objects=selection)
        elif fmt == "stl":
            bpy.ops.wm.stl_export(filepath=str(target), export_selected_objects=selection)
        elif fmt == "fbx":
            bpy.ops.export_scene.fbx(filepath=str(target), use_selection=selection)
        else:
            raise ToolError("format must be glb, obj, stl or fbx")
    return {"path": str(target), "bytes": target.stat().st_size}
