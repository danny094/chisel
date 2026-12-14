# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Remesh in Sculpt mode (like DynaMesh): the whole object becomes an even net again, so it can be sculpted further
after strong pulls. Resolution = voxels along the longest side. Holes are closed first (an open voxel remesh would
lose the whole shell). Details smaller than a voxel would be smoothed away; with details=True every new point is
pulled onto the surface as it was (nearest point within two voxels), so the form keeps its detail.
Only the remesh is applied: the object's own modifiers stay as they are."""

import bmesh
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

from .ops.base import ToolError, ensure_object_mode
from .ops.versions import checkpoint
from .sculpting import MAX_VERTS, target, write_positions

MIN_RES, MAX_RES = 16, 1024


class TooMany(ToolError):
    def __init__(self, points):
        super().__init__(f"{points:,} points")
        self.points = points


# A voxel remesh gives about 1.5 points per voxel face of surface (measured in Blender 5.3 on spheres and sculpts:
# surface / voxel area alone was 33 % low, so a 0.8 M estimate became 1.23 M points the viewer cannot load).
POINTS_PER_VOXEL_AREA = 1.5


def estimate_points(area, voxel):
    """points after a voxel remesh of a surface of this area"""
    return POINTS_PER_VOXEL_AREA * area / (voxel * voxel)


def _estimate(me, voxel):
    area = np.empty(len(me.polygons), np.float32)
    me.polygons.foreach_get("area", area)
    return estimate_points(float(area.sum()), voxel)


def _remeshed(obj, voxel):
    """a new mesh: the object's mesh through a voxel remesh, its other modifiers switched off meanwhile"""
    others = [m for m in obj.modifiers if m.show_viewport]
    mod = obj.modifiers.new("chisel_remesh", "REMESH")
    try:
        for m in others:
            m.show_viewport = False
        mod.mode = "VOXEL"
        mod.voxel_size = voxel
        mod.adaptivity = 0.0
        bpy.context.view_layer.update()
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        return bpy.data.meshes.new_from_object(evaluated)
    finally:
        obj.modifiers.remove(mod)
        for m in others:
            m.show_viewport = True


def rebuild(obj, voxel, source=None, facing=False, limit=None):
    """Voxel-remesh the object's mesh in place (name and materials stay); with a source BVH pull every new point onto
    that surface (nearest point within two voxels). facing=True: only where the surface there faces the same way,
    so points at a merge seam are not pulled onto a part's inside wall. limit: refuse (mesh unchanged) above that
    many points. Returns how many points were pulled."""
    me = obj.data
    new = _remeshed(obj, voxel)
    out = bmesh.new()
    try:
        out.from_mesh(new)
        if not out.verts:
            raise ToolError("The remesh left nothing; try a higher resolution")
        if limit and len(out.verts) > limit:
            raise TooMany(len(out.verts))
        moved = 0
        if source:
            reach = voxel * 2.0
            if facing:
                out.normal_update()
            for v in out.verts:
                loc, nrm = source.find_nearest(v.co, reach)[:2]
                if loc is None or (facing and nrm.dot(v.normal) < 0.3):
                    continue
                v.co = loc
                moved += 1
        for f in out.faces:
            f.smooth = True
        out.to_mesh(me)
        me.update()
    finally:
        out.free()
        bpy.data.meshes.remove(new)
    return moved


def remesh(project, name, changed=None, resolution=128, details=True):
    ensure_object_mode()
    from . import sculpt_strand
    obj = target(name)
    original = sculpt_strand.snapshot(obj)
    # Keep the original datablock untouched through preflight, hole filling,
    # voxel rebuild, strand evaluation and publication of the checkpoint.
    base = obj.data
    old_name = base.name
    working = base.copy()
    changes = []
    try:
        obj.data = working
        if base.users == 0:
            base.name = "Chisel remesh backup"
            working.name = old_name
        brushed = _prepare(obj, changed, original)
        result = _remesh(obj, resolution, details)
        warning = sculpt_strand.follow_surface(obj, changes, original, remesh_from=brushed, voxel=result["voxel"])
        label = f"Remeshed by you: {obj.name} ({result['points']:,} points)"
        meta = checkpoint(project, label[:120], author="user", tool="viewer_sculpt")
    except Exception:
        obj.data = base
        if working.users == 0:
            bpy.data.meshes.remove(working)
        base.name = old_name
        for change in reversed(changes):
            sculpt_strand.finish_follow(change, rollback=True)
        raise
    if base.users == 0:
        bpy.data.meshes.remove(base)
    for change in changes:
        sculpt_strand.finish_follow(change)
    return dict(result, version=meta["id"], strandWarning=warning)


def _prepare(obj, changed, original):
    from . import sculpt_strand
    if changed:  # what was sculpted in the viewer so far
        write_positions(obj, changed)
        return sculpt_strand.snapshot(obj) if original else None
    return original


def _remesh(obj, resolution, details):
    me = obj.data
    before = len(me.vertices)
    co = np.empty(before * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    longest = float((co.max(0) - co.min(0)).max())
    if longest <= 0:
        raise ToolError(f"'{obj.name}' has no size")
    res = min(max(int(resolution), MIN_RES), MAX_RES)
    voxel = longest / res
    estimate = _estimate(me, voxel)
    if estimate > MAX_VERTS:
        fits = int(res * (MAX_VERTS / estimate) ** 0.5) // 8 * 8
        raise ToolError(f"Resolution {res} would give about {int(estimate):,} points; the viewer sculpts up to "
                        f"{MAX_VERTS:,}. Take {max(MIN_RES, fits)} or less")

    bm = bmesh.new()
    bm.from_mesh(me)
    try:
        source = BVHTree.FromBMesh(bm) if details else None  # the surface as it is now, holes and all
        open_edges = sum(1 for e in bm.edges if e.is_boundary)
        filled = 0
        if open_edges:
            faces = len(bm.faces)
            bmesh.ops.holes_fill(bm, edges=bm.edges, sides=100000)
            filled = len(bm.faces) - faces
            bm.to_mesh(me)
            me.update()
    finally:
        bm.free()

    try:
        moved = rebuild(obj, voxel, source, limit=MAX_VERTS)
    except TooMany as many:
        fits = int(res * (MAX_VERTS / many.points) ** 0.5) // 8 * 8
        raise ToolError(f"Resolution {res} gives {many.points:,} points; the viewer sculpts up to {MAX_VERTS:,}. "
                        f"Take {max(MIN_RES, fits)} or less. The mesh stays as it was") from None
    return {"object": obj.name, "before": before, "points": len(me.vertices), "resolution": res, "voxel": voxel,
            "filled_faces": filled, "projected": moved}
