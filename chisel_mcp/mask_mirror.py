# SPDX-License-Identifier: AGPL-3.0-or-later
"""Edit Mirror. Evaluate one disposable native modifier on Blender's main thread."""
import hashlib
import json
import math

import bpy
import bmesh
from mathutils import Matrix, Quaternion, Vector

from . import mask_objects, sculpt_handoff, wire_edges
from .face_groups import GROUP_ATTR

STALE = "mirror_stale"
BAD = "mirror_seam"


def _part(project, mid, revision):
    row = project.mask(mid)
    objects = [o for o in bpy.context.scene.objects if o.get(mask_objects.MASK_KEY) == mid]
    if (not row or not row.get("space") or row.get("face_groups") is None or row.get("mirror")
            or revision != (row.get("changed") or row.get("created")) or len(objects) != 1):
        raise ValueError(STALE)
    obj = objects[0]
    frame = Matrix.LocRotScale(Vector(row.get("object_origin", (0, 0, 0))),
                               Quaternion(row.get("object_rotation", (1, 0, 0, 0))), None)
    if (obj.type != 'MESH' or obj.get("chisel_stamp") != sculpt_handoff.stamp(row)
            or any(abs(x-y) > 1e-6 for a, b in zip(frame, obj.matrix_world) for x, y in zip(a, b))):
        raise ValueError(STALE)
    return row, obj


def _guard(project, row, obj):
    me = obj.data
    if me.uv_layers:
        raise ValueError("mirror_uv")
    if row.get("wires") or wire_edges.read(me):
        raise ValueError("mirror_wires")
    if row.get("modifiers") or obj.modifiers:
        raise ValueError("mirror_stack")
    if (row.get("edit_guard") or row["id"] in getattr(project, "_strand_targets", ())
            or row.get("sculpt_attributes") or row["id"] in getattr(project, "_attribute_meshes", set())
            or obj.get("chisel_edit_guard") or obj.mode != 'OBJECT' or obj.parent or obj.constraints
            or obj.library or me.library or me.users != 1 or sculpt_handoff.sensitive(me)
            or any(e.use_seam or e.use_edge_sharp for e in me.edges)
            or any(f.use_smooth or f.material_index for f in me.polygons)):
        raise ValueError("mirror_protected")
    file = project.root / "sculpt_masks.json"
    if file.exists() and any(p.get("editId") == row["id"] and p["masks"]
                             for p in json.loads(file.read_text(encoding="utf8"))["parts"].values()):
        raise ValueError("mirror_protected")
    if (any(row.get(k) for k in ("straight", "smooth", "cut_verts"))
            or any((row.get("form_rules") or {}).get(k) for k in ("lines", "planes"))
            or any(r >= 0 for r in row.get("rigid") or ())
            or any(i != j for i, j in enumerate(row.get("mir") or ()))):
        raise ValueError("mirror_rules")
    if (len(me.vertices) != len(row["verts"]) or not row["faces"]
            or [list(p.vertices) for p in me.polygons] != row["faces"]
            or not me.attributes.get(GROUP_ATTR) or sculpt_handoff.groups(me) != row["face_groups"]
            or any((obj.matrix_world @ v.co - Vector(p)).length > max(2e-6, Vector(p).length*5e-7)
                   for v, p in zip(me.vertices, row["verts"]))):
        raise ValueError(STALE)


def _extract(project, obj, ev, row, cut):
    # Blender appends reflected faces. Validate provenance before using this ordering.
    n = len(ev.polygons) // 2
    if not n:
        raise ValueError("mirror_empty")
    if len(ev.vertices) > project.MAX_MASK_VERTS:
        raise ValueError("mirror_limit")
    ids = ev.attributes.get("mirror_source")
    if len(ev.polygons) != 2*n or ids is None or not ev.attributes.get(GROUP_ATTR):
        raise ValueError(BAD)
    source = [x.value for x in ids.data]
    groups = sculpt_handoff.groups(ev)
    if (source[:n] != source[n:] or (not cut and n != len(row["faces"]))
            or any(i < 0 or i >= len(row["faces"]) or groups[k] != row["face_groups"][i]
                   for k, i in enumerate(source))):
        raise ValueError(BAD)
    faces = [list(f.vertices) for f in ev.polygons]
    raw = [list(obj.matrix_world @ v.co) for v in ev.vertices]
    if not all(math.isfinite(c) for v in raw for c in v):
        raise ValueError(BAD)
    verts, _, _ = project._check_net(raw, faces, None)
    # Check the coordinates the .blend will actually contain. Never weld by proximity.
    patch = dict(verts=verts, faces=faces, mir=list(range(len(verts))), face_groups=groups)
    free = set((row.get("form_rules") or {}).get("free", []))
    if free:
        patch["form_rules"] = dict(free=[i for i, parent in enumerate(source) if parent in free])
    test = mask_objects._mesh({**row, **patch})
    bm = bmesh.new()
    try:
        bm.from_mesh(test)
        bm.normal_update()
        bm.faces.index_update()
        bm.verts.index_update()
        if (len(test.edges) != len(ev.edges) or wire_edges.read(ev)
                or any(f.area <= 1e-12 or f.normal.dot(ev.polygons[f.index].normal) <= 0 for f in test.polygons)
                or any(e.calc_length() < 1e-9 or not (e.is_boundary or e.is_contiguous) for e in bm.edges)
                or any(not v.is_wire and not v.is_manifold for v in bm.verts)):
            raise ValueError(BAD)
        seams = [sorted(v.index for v in e.verts) for e in bm.edges
                 if e.is_manifold and min(f.index for f in e.link_faces) < n <= max(f.index for f in e.link_faces)]
    finally:
        bm.free()
        bpy.data.meshes.remove(test)
    return patch, sorted(seams)


def _candidate(project, obj, ref, row, axis, cut, flip, distance):
    mesh = obj.data.copy()
    temp = None
    try:
        idx = mesh.attributes.new("mirror_source", 'INT', 'FACE')
        idx.data.foreach_set("value", list(range(len(mesh.polygons))))
        temp = bpy.data.objects.new("Chisel Mirror Preview", mesh)
        bpy.context.scene.collection.objects.link(temp)
        temp.matrix_world = obj.matrix_world.copy()
        mod = temp.modifiers.new("Mirror", 'MIRROR')
        mod.use_axis = [i == axis for i in range(3)]
        if obj != ref:
            mod.mirror_object = ref
        mod.use_bisect_axis[axis] = cut
        mod.use_bisect_flip_axis[axis] = flip
        # Independent native cut tolerance. The panel controls only the pair distance.
        mod.bisect_threshold = 0.001
        mod.use_mirror_merge = True
        mod.merge_threshold = distance / 1000
        if not math.isclose(mod.merge_threshold, distance/1000, rel_tol=1e-6):
            raise ValueError("mirror_distance")
        graph = bpy.context.evaluated_depsgraph_get()
        ev = temp.evaluated_get(graph).data
        return _extract(project, obj, ev, row, cut)
    finally:
        if temp is not None:
            bpy.data.objects.remove(temp, do_unlink=True)
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)


def evaluate(project, request):
    from .ops.owner import scene_mismatch
    if scene_mismatch(project) or request.get("scope") != project.reference_scope:
        raise ValueError(STALE)
    axis, distance = request.get("axis"), request.get("distance")
    cut, flip = request.get("bisect"), request.get("flip")
    if (axis not in ("X", "Y", "Z") or type(distance) not in (float, int) or not 0 <= distance <= 1000
            or type(cut) != bool or type(flip) != bool or (flip and not cut)):
        raise ValueError("mirror_distance")
    with project._lock:
        row, obj = _part(project, request.get("id"), request.get("revision"))
        ref = obj
        if request.get("ref"):
            other, ref = _part(project, request["ref"], request.get("referenceRevision"))
            if ref == obj or not other.get("object_origin"):
                raise ValueError(STALE)
        _guard(project, row, obj)
        index = "XYZ".index(axis)
        patch, seams = _candidate(project, obj, ref, row, index, cut, flip, distance)
        if ref != obj:
            patch["mirror_reference"] = dict(id=request["ref"], revision=request["referenceRevision"])
        # Compare the fresh native result to the exact preview before the sole write.
        settings = {k: v for k, v in request.items() if k != "accept"}
        stamp = hashlib.sha256(json.dumps([settings, patch, seams], sort_keys=True).encode()).hexdigest()
        if "accept" in request:
            if request["accept"] != stamp:
                raise ValueError(STALE)
            return project.update_mask(row["id"], patch, expected_revision=request["revision"])
        frame = ref.matrix_world.inverted() @ obj.matrix_world
        offsets = [(frame @ v.co)[index] for v in obj.data.vertices]
        return dict(**patch, seams=seams, stamp=stamp, crossing=not cut and min(offsets) < -1e-8 and max(offsets) > 1e-8)
