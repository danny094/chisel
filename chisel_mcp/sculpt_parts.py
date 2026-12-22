# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Parts in Sculpt mode (like ZBrush SubTools): every ball you add is an object of its own, sculpted on its own,
until you merge parts on purpose. A new ball gets the point density of the part you sculpt (so merging later looks
even). Merge = one closed shell: the parts go into one mesh, holes are closed, a voxel remesh at the finest part's
density fuses them, and the points are pulled back onto the old surfaces (not onto a part's inside wall)."""

import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from .ops.base import ToolError, ensure_object_mode
from .ops.versions import checkpoint
from .sculpt_remesh import estimate_points, rebuild
from .sculpting import MAX_VERTS, _native_mask, checked_positions, target, write_positions

ICO_EDGE = 1.0515  # edge of an icosahedron / its radius; every subdivision halves it


def _scale(obj):
    s = obj.matrix_world.to_scale()
    return (abs(s.x) + abs(s.y) + abs(s.z)) / 3 or 1.0


def edge_length(obj):
    """mean edge length in world units"""
    me = obj.data
    if not me.edges:
        return 0.0
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    ed = np.empty(len(me.edges) * 2, np.int64)
    me.edges.foreach_get("vertices", ed)
    ed = ed.reshape(-1, 2)
    return float(np.linalg.norm(co[ed[:, 0]] - co[ed[:, 1]], axis=1).mean()) * _scale(obj)


def ball(project, center, radius, like=None, changed=None):
    """A new ball as a part of its own, centred on `center` (world), with the density of the part `like`."""
    ensure_object_mode()
    if not center or len(center) != 3:
        raise ToolError("center must be [x, y, z]")
    radius = min(max(float(radius), 0.002), 100.0)
    ref = target(like,project) if like else None
    if ref and changed and ref.get('chisel_mask'):
        raise ToolError("Save or discard these strokes first.")
    if ref is not None and changed:
        write_positions(ref, checked_positions(project, ref, changed))  # what was sculpted on it so far
    edge = edge_length(ref) if ref is not None else 0.0
    if edge <= 0:
        edge = radius / 20
    subdivisions = int(round(1 + math.log2(max(ICO_EDGE * radius / edge, 1.0))))
    subdivisions = min(max(subdivisions, 3), 8)  # 3: 162 points ... 8: 164 k
    me = bpy.data.meshes.new("Ball")
    bm = bmesh.new()
    try:
        bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=radius)
        for f in bm.faces:
            f.smooth = True
        bm.to_mesh(me)
    finally:
        bm.free()
    if ref is not None and ref.data.materials:
        me.materials.append(ref.data.materials[0])
    obj = bpy.data.objects.new("Ball", me)
    obj.location = Vector(center)
    collection = ref.users_collection[0] if ref and not ref.get("chisel_mask") and ref.users_collection else bpy.context.scene.collection
    collection.objects.link(obj)
    obj["chisel_sculpt_part"] = True
    meta = checkpoint(project, f"Ball added by you: {obj.name}", author="user", tool="viewer_sculpt")
    return {"object": obj.name, "points": len(me.vertices), "version": meta["id"]}


def _area(obj):
    area = np.empty(len(obj.data.polygons), np.float32)
    obj.data.polygons.foreach_get("area", area)
    return float(area.sum()) * _scale(obj) ** 2


def merge(project, names, active=None, changed=None):
    """Fuse the parts into one closed shell. It keeps the name, place and material of the largest part (the body,
    not the ball put onto it); `active` with changed: unsaved strokes on that part, written first."""
    ensure_object_mode()
    names = list(dict.fromkeys(str(n) for n in names or [] if n))
    if len(names) < 2:
        raise ToolError("Mark at least two parts to merge")
    parts = [target(n) for n in names]
    from . import sculpt_masks
    for part in parts:
        from .sculpt_strand import _outputs
        if _outputs(part.name):
            raise ToolError("Resolve attached strands first.")
        sculpt_masks.guard(project, part)
        mask = _native_mask(part.data)
        if mask is not None and mask.any():
            raise ToolError("Merge would discard a Blender mask. Mesh unchanged.")
    keep = max(parts, key=_area)
    if active and changed:
        ref = target(active)
        write_positions(ref, checked_positions(project, ref, changed))
    voxel_world = min(e for e in (edge_length(p) for p in parts) if e > 0)
    voxel = voxel_world / _scale(keep)  # keep's object space

    # every part into keep's mesh, in keep's object space
    inv = keep.matrix_world.inverted()
    bm = bmesh.new()
    try:
        bm.from_mesh(keep.data)
        for p in parts:
            if p is keep:
                continue
            tmp = p.data.copy()
            try:
                tmp.transform(inv @ p.matrix_world)
                bm.from_mesh(tmp)  # appends
            finally:
                bpy.data.meshes.remove(tmp)
        area = sum(f.calc_area() for f in bm.faces)
        if estimate_points(area, voxel) > MAX_VERTS:
            raise ToolError(f"The merged part would get about {int(estimate_points(area, voxel)):,} points (more than "
                            f"{MAX_VERTS:,}); remesh the finest part coarser first")
        source = BVHTree.FromBMesh(bm)
        if any(e.is_boundary for e in bm.edges):
            bmesh.ops.holes_fill(bm, edges=bm.edges, sides=100000)
        bm.to_mesh(keep.data)
        keep.data.update()
    finally:
        bm.free()

    gone = []
    for p in parts:
        if p is keep:
            continue
        data = p.data
        gone.append(p.name)
        bpy.data.objects.remove(p, do_unlink=True)
        if data.users == 0:
            bpy.data.meshes.remove(data)
    rebuild(keep, voxel, source, facing=True)
    project.forget_hidden(gone)
    from . import sculpt_threads
    sculpt_threads.rename_parts(project, {name: keep.name for name in gone})  # their thread points now sit on keep
    label = f"Merged by you: {' + '.join([keep.name] + gone)}"
    meta = checkpoint(project, label[:120], author="user", tool="viewer_sculpt")
    return {"object": keep.name, "merged": gone, "points": len(keep.data.vertices), "version": meta["id"]}
