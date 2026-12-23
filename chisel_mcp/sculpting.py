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

from . import sculpt_guard
from .ops.base import ToolError, ensure_object_mode
from .ops.versions import checkpoint

# Measured on an M4 (dev.61): 2.9 M points sculpt at ~74 fps, load in 6 s, save in 5 s; at 3.9 M the hit-test
# refit stalls ~200 ms and saving takes 7 s. Saves send only moved points (server.SCULPT_MAX_BODY holds a whole mesh).
MAX_VERTS = 3_000_000
BLOB_DETAIL = {1: 5, 2: 6, 3: 7, 4: 8}  # level -> bmesh icosphere subdivisions (1 = bare icosahedron): 2.5 k, 10 k, 41 k, 164 k points


def _b64(array):
    return base64.b64encode(np.ascontiguousarray(array).tobytes()).decode("ascii")


def target(name, project=None):
    from . import mask_objects
    obj = bpy.data.objects.get(str(name or ""))
    if obj is None or obj.type != "MESH":
        raise ToolError(f"No mesh object '{name}' in Blender (reload the viewer)")
    if obj.get("chisel_strand_graph"):
        source = obj.get("chisel_strand_source") or "its base object"
        raise ToolError(f"'{obj.name}' is a strand: it follows '{source}' and is not sculpted itself")
    if mask_objects.is_mask(obj):
        from . import sculpt_handoff
        if project is None:
            raise ToolError("This operation is unavailable on a shared Edit mesh.")
        sculpt_handoff.validate(project,obj)
    if obj.data.shape_keys:
        raise ToolError(f"'{obj.name}' has shape keys; sculpting would only move the basis. Apply them in Blender first")
    return obj


def _native_mask(me):
    """Read only. Preserve all Blender values, including fractional weights."""
    layer = me.attributes.get(".sculpt_mask")
    if layer is None:
        return None
    if layer.domain != "POINT" or layer.data_type != "FLOAT":
        raise ToolError("Invalid Blender sculpt mask. Check the source mesh.")
    values = np.empty(len(me.vertices), np.float32)
    layer.data.foreach_get("value", values)
    if not np.isfinite(values).all():
        raise ToolError("Invalid Blender sculpt mask values.")
    return values


def _display_key(project, obj):
    """Browser-local display preference, scoped to this project's part and branch of creation."""
    if not project:
        return None
    versions = {v["id"]: v for v in project.versions()}
    step_id = project.state.get("active")
    birth = None
    while step_id in versions:
        step = versions.pop(step_id)
        if obj.name in step.get("added", ()):
            birth = step
            break
        step_id = step.get("parent")
    if not obj.get("chisel_sculpt_part") and not (
            birth and birth.get("tool") == "viewer_sculpt"
            and birth.get("label") == f"New blob: {obj.name}"):
        return None
    origin = birth["id"] if birth else ""
    return hashlib.sha256(f"{project.root}\0{origin}\0{obj.name}".encode()).hexdigest()


def mesh(name, project=None):
    """The mesh to sculpt: positions (float32, object space), triangles (uint32 vertex indices), world matrix."""
    ensure_object_mode()
    obj = target(name, project)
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
    mask = _native_mask(me)
    protected = weights = None
    if mask is not None and mask.any():
        # Keep the binary lock field for older viewers. Only fractional masks need floats.
        protected = _b64((mask >= 1.0).astype(np.uint8))
        if ((mask > 0) & (mask < 1)).any():
            weights = _b64(mask)
        warnings.append("Blender mask: fully masked points stay protected.")
    revision = sculpt_guard.revision(project, obj, co, tris) if project else None
    from . import sculpt_masks
    from .groom.native import find
    return {"groomBlocked":any(m.show_render or m.show_viewport for m in obj.modifiers),"groom":find(obj) is not None,"editId":obj.get("chisel_mask"), "editStamp":obj.get("chisel_stamp"), "savedMasks": sculpt_masks.describe(project, obj) if project else None, "displayKey": _display_key(project, obj), "revision": revision, "nativeLocks": protected, "nativeMask": weights, "object": obj.name, "count": n, "triangles": len(tris) // 3, "verts": _b64(co), "tris": _b64(tris),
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


def checked_positions(project, obj, changed):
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
    mask = _native_mask(me)
    if mask is not None and (mask[idx] >= 1.0).any():
        raise ToolError("A point is protected by the Blender mask. Reload Sculpt.")
    from . import sculpt_masks
    coords = co.reshape(-1, 3)
    sculpt_masks.check_delta(project, obj, changed, idx, coords)
    return idx, coords


def write_positions(obj, positions):
    idx, coords = positions
    if not idx.size:
        return
    me = obj.data
    all_co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", all_co)
    all_co.reshape(-1, 3)[idx] = coords
    me.vertices.foreach_set("co", all_co)
    me.update()


def apply(project, name, changed):
    """Rollback point edits and derived strands together on pre-publication failure."""
    ensure_object_mode()
    if getattr(project, "_sculpt_uncertain", False):
        raise ToolError(sculpt_guard.UNCERTAIN)
    obj = target(name, project)
    from . import sculpt_strand, sculpt_handoff
    from .groom.native import find
    if find(obj):
        raise ToolError("Groom: Hautänderung braucht Neubindung / Skin edit needs root rebind")
    delta = checked_positions(project, obj, changed)
    before = sculpt_strand.snapshot(obj)
    if before is None:
        positions = np.empty(len(obj.data.vertices) * 3, np.float32)
        obj.data.vertices.foreach_get("co", positions)
    else:
        positions = before[3].ravel()
    changes = []
    previous = None
    try:
        write_positions(obj, delta)
        warning = sculpt_strand.follow_surface(obj, changes, before)
        previous = sculpt_guard.history(project)
        meta = sculpt_handoff.publish(project, obj, checkpoint, f"Sculpted by you: {obj.name}"[:120])
    except Exception as exc:
        if sculpt_guard.publication_uncertain(project, previous):
            for change in changes:
                sculpt_strand.finish_follow(change)
            raise ToolError(sculpt_guard.UNCERTAIN) from exc
        obj.data.vertices.foreach_set("co", positions)
        obj.data.update()
        for change in reversed(changes):
            sculpt_strand.finish_follow(change, rollback=True)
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
    obj["chisel_sculpt_part"] = True
    meta = checkpoint(project, f"New blob: {obj.name}", author="user", tool="viewer_sculpt")
    return {"object": obj.name, "points": len(me.vertices), "version": meta["id"]}
