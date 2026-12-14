# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Sculpt mode of the viewer, Blender side. The brushes run in the browser (live, no round trip per dab); Blender
only hands out the mesh (vertex positions + triangles in Blender's own vertex order) and takes the moved positions
back as one step by the person. The start shape is the blob: an even icosphere, like a lump of clay."""

import base64
import hashlib

import bmesh
import bpy
import numpy as np

from .ops.base import ToolError, ensure_object_mode
from .ops.versions import checkpoint

# Measured on an M4 (dev.61): 2.9 M points sculpt at ~74 fps, load in 6 s, save in 5 s; at 3.9 M the hit-test
# refit stalls ~200 ms and saving takes 7 s. Saves send only moved points (server.SCULPT_MAX_BODY holds a whole mesh).
MAX_VERTS = 3_000_000
BLOB_DETAIL = {1: 5, 2: 6, 3: 7, 4: 8}  # level -> bmesh icosphere subdivisions (1 = bare icosahedron): 2.5 k, 10 k, 41 k, 164 k points


def _b64(array):
    return base64.b64encode(np.ascontiguousarray(array).tobytes()).decode("ascii")


def target(name):
    from . import mask_objects
    obj = bpy.data.objects.get(str(name or ""))
    if obj is None or obj.type != "MESH":
        raise ToolError(f"No mesh object '{name}' in Blender (reload the viewer)")
    if obj.get("chisel_strand_graph"):
        source = obj.get("chisel_strand_source") or "its base object"
        raise ToolError(f"'{obj.name}' is a strand: it follows '{source}' and is not sculpted itself")
    if mask_objects.is_mask(obj):
        raise ToolError(f"'{obj.name}' is a mask: masks are edited in Edit Mode, not sculpted")
    if obj.data.shape_keys:
        raise ToolError(f"'{obj.name}' has shape keys; sculpting would only move the basis. Apply them in Blender first")
    return obj


def mesh(name):
    """The mesh to sculpt: positions (float32, object space), triangles (uint32 vertex indices), world matrix."""
    ensure_object_mode()
    obj = target(name)
    me = obj.data
    n = len(me.vertices)
    if not n:
        raise ToolError(f"'{obj.name}' has no points")
    if n > MAX_VERTS:
        raise ToolError(f"'{obj.name}' has {n:,} points; the viewer sculpts up to {MAX_VERTS:,}. "
                        "Go back one step under Versions, or remesh it coarser in Blender")
    co, tris, transform = surface_arrays(obj)
    matrix = [float(v) for row in transform for v in row]  # row major
    warnings = []
    mods = [m.type for m in obj.modifiers if m.show_viewport]
    if mods:
        warnings.append("Modifiers stay on top of the sculpt: " + ", ".join(mods))
    if obj.find_armature():
        warnings.append("Rigged: you sculpt the rest pose")
    return {"object": obj.name, "count": n, "triangles": len(tris) // 3, "verts": _b64(co), "tris": _b64(tris),
            "matrix": matrix, "warnings": warnings, "strandBinding": surface_key(co,tris,transform)}


def surface_arrays(obj):
    """The actual object-space surface used by Sculpt and Strand, before modifiers."""
    co, tris = mesh_surface_arrays(obj.data)
    return co,tris,obj.matrix_world.copy()


def mesh_surface_arrays(me):
    co = np.empty(len(me.vertices)*3,np.float32)
    me.vertices.foreach_get("co",co)
    me.calc_loop_triangles()
    tris = np.empty(len(me.loop_triangles)*3,np.uint32)
    me.loop_triangles.foreach_get("vertices",tris)
    return co,tris


def surface_key(co,tris,transform):
    # Preserve the preexisting stored fingerprint, including the transform.
    digest = hashlib.sha256(co.tobytes())
    digest.update(tris.tobytes())
    digest.update(np.asarray(transform).tobytes())
    return digest.hexdigest()


def write_positions(obj, changed):
    """The points the viewer moved into the mesh, after checking they still fit.
    changed = {"count": points of the mesh the viewer sculpts, "idx": base64 uint32 point numbers,
    "co": base64 float32 object-space positions of those points}. Only moved points travel, so a save stays small
    however fine the mesh is."""
    me = obj.data
    if not isinstance(changed, dict):
        raise ToolError("Bad positions: expected {count, idx, co}")
    try:
        idx = np.frombuffer(base64.b64decode(changed.get("idx") or ""), np.uint32)
        co = np.frombuffer(base64.b64decode(changed.get("co") or ""), np.float32)
    except (TypeError, ValueError) as error:
        raise ToolError(f"Bad positions: {error}") from None
    n = len(me.vertices)
    if changed.get("count") != n:
        raise ToolError(f"'{obj.name}' changed in Blender meanwhile ({n} points, the viewer has "
                        f"{changed.get('count')}); leave Sculpt mode and start again")
    if co.size != idx.size * 3 or (idx.size and int(idx.max()) >= n):
        raise ToolError("Bad positions: point numbers and positions do not match; nothing was saved")
    if not np.isfinite(co).all():
        raise ToolError("The positions contain invalid numbers; nothing was saved")
    if not idx.size:
        return
    all_co = np.empty(n * 3, np.float32)
    me.vertices.foreach_get("co", all_co)
    all_co.reshape(-1, 3)[idx] = co.reshape(-1, 3)
    me.vertices.foreach_set("co", all_co)
    me.update()


def apply(project, name, changed):
    """Write the sculpted positions back and save one step by the person."""
    ensure_object_mode()
    obj = target(name)
    from . import sculpt_strand
    before = sculpt_strand.snapshot(obj)
    write_positions(obj, changed)
    changes = []
    try:
        warning = sculpt_strand.follow_surface(obj, changes, before)
        meta = checkpoint(project, f"Sculpted by you: {obj.name}"[:120], author="user", tool="viewer_sculpt")
    except Exception:
        for change in reversed(changes):
            sculpt_strand.finish_follow(change, rollback=True)
        if before:
            obj.data.vertices.foreach_set("co", before[3].ravel())
            obj.data.update()
        raise
    for change in changes:
        sculpt_strand.finish_follow(change)
    co, tris, transform = surface_arrays(obj)
    return {"object": obj.name, "version": meta["id"], "strandWarning": warning,
            "strandBinding": surface_key(co, tris, transform)}


def _free_x(radius):
    """0 in an empty scene, else right of everything visible, so a new blob never sits inside another object."""
    from mathutils import Vector
    from . import mask_objects
    right = None
    for o in bpy.context.scene.objects:
        if o.type != "MESH" or not o.visible_get() or mask_objects.is_mask(o):
            continue
        x = max((o.matrix_world @ Vector(c)).x for c in o.bound_box)
        right = x if right is None else max(right, x)
    return 0.0 if right is None else round(right + radius * 1.4, 3)


def blob(project, detail=3, radius=0.5):
    """A new sculpting blob standing on the floor: at the origin, or right of what is already there."""
    ensure_object_mode()
    subdivisions = BLOB_DETAIL.get(int(detail), 7)
    radius = min(max(float(radius), 0.01), 100.0)
    me = bpy.data.meshes.new("Blob")
    bm = bmesh.new()
    try:
        bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=radius)
        for face in bm.faces:
            face.smooth = True
        bm.to_mesh(me)
    finally:
        bm.free()
    obj = bpy.data.objects.new("Blob", me)
    obj.location = (_free_x(radius), 0.0, radius)
    bpy.context.scene.collection.objects.link(obj)
    meta = checkpoint(project, f"New blob: {obj.name}", author="user", tool="viewer_sculpt")
    return {"object": obj.name, "points": len(me.vertices), "version": meta["id"]}
