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

from . import sculpt_guard
from .ops.base import ToolError, ensure_object_mode
from .ops.versions import checkpoint
from .sculpting import MAX_VERTS, checked_positions, target, write_positions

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


def _remesh_risks(me):
    """Report destructive losses before making a working mesh or writing deltas."""
    from .wire_edges import read
    if read(me):
        yield "loose edges"
    uv = {layer.name for layer in me.uv_layers}
    if uv:
        yield "UVs"
    if any(v.groups for v in me.vertices):
        yield "vertex weights"
    transient = {".select_vert", ".select_edge", ".select_poly",
                 ".uv_select_vert", ".uv_select_edge", ".uv_select_face"}
    for attr in me.attributes:
        key = attr.name
        if attr.is_required or key in uv or key in transient:
            continue
        if key == ".sculpt_mask" and attr.domain == 'POINT' and attr.data_type == 'FLOAT':
            values = np.empty(len(me.vertices), np.float32)
            attr.data.foreach_get("value", values)
            if values.any():
                yield "Blender mask"
        elif key in (".sculpt_face_set", "chisel_face_group"):
            yield "Face Sets" if key == ".sculpt_face_set" else "face groups"
        elif key in ("sharp_face", "sharp_edge", ".hide_vert", ".hide_edge", ".hide_poly",
                     "material_index", "uv_seam") and attr.data_type in ("BOOLEAN", "INT"):
            values = np.empty(len(attr.data), np.bool_ if attr.data_type == "BOOLEAN" else np.int32)
            attr.data.foreach_get("value", values)
            if key == "sharp_face":  # uniform shading is a standard mesh default
                if values.any() and not values.all():
                    yield "mixed shading"
            elif values.any():
                yield key
        else:
            yield "attribute " + key


def remesh(project, name, changed=None, resolution=128, details=True, preview_mm=None):
    ensure_object_mode()
    from . import sculpt_strand
    obj = target(name, project)
    from . import sculpt_masks
    sculpt_masks.guard(project, obj)
    risks = list(_remesh_risks(obj.data))
    if obj.data.attributes.get("chisel_face_group"):
        from . import sculpt_voxel
        from .strand_actions import check_part
        check_part(project, obj)
        if (obj.data.users != 1 or obj.data.has_custom_normals or obj.vertex_groups
                or sculpt_strand.snapshot(obj) is not None or obj.data.animation_data
                or any(s.link != 'DATA' for s in obj.material_slots)):
            raise ToolError(sculpt_voxel.DATA)
        risks = [k for k in risks if k not in ("face groups", "material_index", "mixed shading")]
        if not risks:
            return _grouped(project, obj, changed, resolution, details, preview_mm)
    if risks:
        raise ToolError("Remesh stopped. Would discard " + ", ".join(risks) + ". Mesh unchanged.")
    delta = checked_positions(project, obj, changed) if changed else None
    original = sculpt_strand.snapshot(obj)
    # Keep the original datablock untouched through preflight, hole filling,
    # voxel rebuild, strand evaluation and publication of the checkpoint.
    base = obj.data
    old_name = base.name
    working = base.copy()
    changes = []
    previous = None
    try:
        obj.data = working
        if base.users == 0:
            base.name = "Chisel remesh backup"
            working.name = old_name
        brushed = _prepare(obj, delta, original)
        result = _remesh(obj, resolution, details, preview_mm)
        warning = sculpt_strand.follow_surface(obj, changes, original, remesh_from=brushed, voxel=result["voxel"])
        label = f"Remeshed by you: {obj.name} ({result['points']:,} points)"
        previous = sculpt_guard.history(project)
        meta = checkpoint(project, label[:120], author="user", tool="viewer_sculpt")
    except Exception as exc:
        if sculpt_guard.publication_uncertain(project, previous):
            if base.users == 0:
                bpy.data.meshes.remove(base)
            for change in changes:
                sculpt_strand.finish_follow(change)
            raise ToolError(sculpt_guard.UNCERTAIN) from exc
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


def _prepare(obj, delta, original):
    from . import sculpt_strand
    if delta:
        write_positions(obj, delta)
        return sculpt_strand.snapshot(obj) if original else None
    return original


def _grouped(project, obj, changed, resolution, details, preview_mm):
    from . import sculpt_handoff as hand, sculpt_voxel, sculpt_region_mesh
    from .sculpt_preview import _publish
    base = obj.data
    delta = checked_positions(project, obj, changed) if changed else None
    source = base.copy() if delta else base
    try:
        if delta:
            from types import SimpleNamespace
            write_positions(SimpleNamespace(data=source), delta)
        res, voxel, estimate = _pitch(obj, source, resolution, preview_mm)
        shared = bool(obj.get("chisel_mask"))
        if shared and estimate > 8 * project.MAX_MASK_VERTS:
            raise ToolError(hand.LIMIT)
        if estimate > sculpt_region_mesh.MAX_FACES:
            raise ToolError(sculpt_region_mesh.LIMIT)
        work = sculpt_voxel.candidate(source, voxel, details, project.MAX_MASK_VERTS if shared else None)
    finally:
        if source != base:
            bpy.data.meshes.remove(source)
    try:
        result = _publish(project, obj, work, None, None, None, voxel=True)
        return dict(result, resolution=res, voxel=voxel, filled_faces=0, topologyReplaced=True)
    finally:
        if not work.users:
            bpy.data.meshes.remove(work)


def _pitch(obj, me, resolution, preview_mm):
    before = len(me.vertices)
    co = np.empty(before * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    longest = float((co.max(0) - co.min(0)).max())
    if longest <= 0:
        raise ToolError(f"'{obj.name}' has no size")
    res = min(max(int(resolution), MIN_RES), MAX_RES)
    voxel = longest / res
    if preview_mm is not None:
        # The preview uses one world-space pitch. A scaled or sheared object
        # may have changed since the local-coordinate revision was fetched.
        axes = np.array(obj.matrix_world.to_3x3(), dtype=np.float64)
        gram = axes.T @ axes
        factor = float(gram[0, 0])
        if (factor <= 0 or not np.allclose(gram, np.eye(3) * factor, atol=factor*1e-5, rtol=0)
                or not np.isclose(float(preview_mm), voxel * np.sqrt(factor) * 1000, atol=0, rtol=1e-5)):
            raise ToolError("Voxel scale changed. Reload Sculpt before previewing again.")
    return res, voxel, _estimate(me, voxel)


def _remesh(obj, resolution, details, preview_mm=None):
    me = obj.data
    before = len(me.vertices)
    res, voxel, estimate = _pitch(obj, me, resolution, preview_mm)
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
