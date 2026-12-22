# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""mesh_modify: modifiers and bmesh operations on existing meshes."""

import bmesh

from .base import ToolError, apply_all_modifiers, apply_scale, ensure_object_mode, get_object, r3, tri_count

MODIFIER_OPS = {"remesh_voxel", "decimate", "subdivide", "smooth", "solidify", "bevel", "mirror", "modifier"}


BMESH_OPS = {"merge_by_distance", "fill_holes", "recalc_normals", "remove_loose", "remove_small_parts", "symmetrize",
             "shade_smooth", "shade_flat", "triangulate"}


def _add_modifier(obj, op):
    kind = op["op"]
    if kind == "remesh_voxel":
        size = float(op.get("voxel_size", 0.02))
        dims = obj.dimensions
        estimate = (max(dims.x, size) * max(dims.y, size) * max(dims.z, size)) / size ** 3
        if size <= 0 or estimate > 2.5e8:
            raise ToolError(f"voxel_size {size} is too small for an object of {r3(dims, 3)} m. Try >= {round((dims.x*dims.y*dims.z/2e8)**(1/3), 4)}")
        m = obj.modifiers.new("chisel", "REMESH")
        m.mode = "VOXEL"
        m.voxel_size = size
        m.adaptivity = float(op.get("adaptivity", 0.0))
        return
    if kind == "decimate":
        m = obj.modifiers.new("chisel", "DECIMATE")
        if op.get("target_tris"):
            ratio = float(op["target_tris"]) / max(1, tri_count(obj.data))
        else:
            ratio = float(op.get("ratio", 0.5))
        m.ratio = max(0.001, min(1.0, ratio))
        return
    if kind == "subdivide":
        m = obj.modifiers.new("chisel", "SUBSURF")
        m.levels = m.render_levels = max(1, min(4, int(op.get("levels", 1))))
        return
    if kind == "smooth":
        m = obj.modifiers.new("chisel", "SMOOTH")
        m.factor = float(op.get("factor", 0.5))
        m.iterations = max(1, min(100, int(op.get("iterations", 5))))
        return
    if kind == "solidify":
        m = obj.modifiers.new("chisel", "SOLIDIFY")
        m.thickness = float(op.get("thickness", 0.02))
        return
    if kind == "bevel":
        m = obj.modifiers.new("chisel", "BEVEL")
        m.width = float(op.get("width", 0.02))
        m.segments = max(1, min(12, int(op.get("segments", 3))))
        return
    if kind == "mirror":
        m = obj.modifiers.new("chisel", "MIRROR")
        axis = op.get("axis", "X").upper()
        m.use_axis = (axis == "X", axis == "Y", axis == "Z")
        m.use_clip = True
        return
    if kind == "modifier":
        mtype = str(op.get("type", "")).upper()
        try:
            m = obj.modifiers.new("chisel", mtype)
        except TypeError:
            raise ToolError(f"Unknown modifier type '{mtype}'") from None
        for key, value in (op.get("settings") or {}).items():
            if not hasattr(m, key):
                obj.modifiers.remove(m)
                raise ToolError(f"Modifier {mtype} has no setting '{key}'")
            setattr(m, key, value)
        return


def _bmesh_op(obj, op):
    me = obj.data
    kind = op["op"]
    if kind in ("shade_smooth", "shade_flat"):
        me.polygons.foreach_set("use_smooth", [kind == "shade_smooth"] * len(me.polygons))
        me.update()
        return
    bm = bmesh.new()
    bm.from_mesh(me)
    try:
        if kind == "merge_by_distance":
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=float(op.get("distance", 0.0001)))
        elif kind == "fill_holes":
            bmesh.ops.holes_fill(bm, edges=bm.edges, sides=int(op.get("max_sides", 0)) or 100000)
        elif kind == "recalc_normals":
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        elif kind == "remove_loose":
            loose_edges = [e for e in bm.edges if not e.link_faces]
            bmesh.ops.delete(bm, geom=loose_edges, context="EDGES")
            loose_verts = [v for v in bm.verts if not v.link_edges]
            bmesh.ops.delete(bm, geom=loose_verts, context="VERTS")
        elif kind == "remove_small_parts":
            # islands of connected faces; drop those smaller than min_ratio of the biggest (generator crumbs)
            ratio = float(op.get("min_ratio", 0.02))
            seen, islands = set(), []
            for face in bm.faces:
                if face.index in seen:
                    continue
                stack, island = [face], []
                seen.add(face.index)
                while stack:
                    f = stack.pop()
                    island.append(f)
                    for e in f.edges:
                        for nb in e.link_faces:
                            if nb.index not in seen:
                                seen.add(nb.index)
                                stack.append(nb)
                islands.append(island)
            if islands:
                biggest = max(len(i) for i in islands)
                small = [f for i in islands if len(i) < biggest * ratio for f in i]
                if small:
                    bmesh.ops.delete(bm, geom=small, context="FACES")
                    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_edges], context="VERTS")
        elif kind == "symmetrize":
            direction = str(op.get("direction", "-X")).upper()
            if direction not in ("X", "Y", "Z", "-X", "-Y", "-Z"):
                raise ToolError("direction must be X, Y, Z, -X, -Y or -Z")
            bmesh.ops.symmetrize(bm, input=bm.verts[:] + bm.edges[:] + bm.faces[:], direction=direction)
        elif kind == "triangulate":
            bmesh.ops.triangulate(bm, faces=bm.faces)
        bm.to_mesh(me)
    finally:
        bm.free()
    me.update()


def mesh_modify(object, operations, *, project=None):
    ensure_object_mode()
    obj = get_object(object, mesh=True)
    if not operations:
        raise ToolError("operations must contain at least one step")
    # A generic modifier call also bakes the existing stack. Preflight before
    # even applying scale or running an earlier operation in this request.
    remesh = any(op.get("op") == "remesh_voxel" or
                 (op.get("op") == "modifier" and str(op.get("type")).upper() == "REMESH")
                 for op in operations)
    if remesh or (any(m.type == 'REMESH' for m in obj.modifiers)
                  and any(op.get("op") in MODIFIER_OPS for op in operations)):
        from .. import sculpt_masks, sculpting
        if project is not None:
            sculpt_masks.guard(project, obj)
        elif obj.get(sculpt_masks.KEY):
            raise ToolError(sculpt_masks.WRONG)
        mask = sculpting._native_mask(obj.data)
        if mask is not None and mask.any():
            raise ToolError("Remesh stopped. Would discard Blender mask. Mesh unchanged.")
    before = {"verts": len(obj.data.vertices), "tris": tri_count(obj.data)}
    done = []
    for op in operations:
        kind = op.get("op")
        if kind in MODIFIER_OPS:
            apply_scale(obj)  # bevel/solidify/remesh widths in true meters
            _add_modifier(obj, op)
            apply_all_modifiers(obj)
        elif kind in BMESH_OPS:
            _bmesh_op(obj, op)
        else:
            raise ToolError(f"Unknown op '{kind}'. Allowed: {sorted(MODIFIER_OPS | BMESH_OPS)}")
        done.append(kind)
    return {"object": obj.name, "applied": done, "before": before,
            "after": {"verts": len(obj.data.vertices), "tris": tri_count(obj.data)}}
