# SPDX-License-Identifier: AGPL-3.0-or-later
"""Join copies in Blender. Accept only a verified concatenation, never a spatial match."""
import hashlib
import json
from contextlib import contextmanager

import bpy
import numpy as np

from . import face_groups, sculpt_masks, sculpt_handoff, sculpt_guard, sculpting
from .ops.base import ToolError

UNSAFE = "Cannot preserve these mesh attributes or bindings. Objects unchanged."
LIMIT = "The active Edit object would exceed 20,000 points. Select an independent Sculpt target."
GROUP = face_groups.GROUP_ATTR
_FIELDS = {"INT": ("value", 1, "i"), "FLOAT": ("value", 1, "f"),
           "BOOLEAN": ("value", 1, "?"), "FLOAT_VECTOR": ("vector", 3, "f"),
           "FLOAT2": ("vector", 2, "f"), "FLOAT_COLOR": ("color", 4, "f"),
           "BYTE_COLOR": ("color_srgb", 4, "f")}
_INTERNAL = {"position", ".edge_verts", ".corner_vert", ".corner_edge", "material_index",
             ".select_vert", ".select_edge", ".select_poly", GROUP}


def values(attr):
    if attr.data_type not in _FIELDS:
        raise ToolError(UNSAFE)
    prop, width, dtype = _FIELDS[attr.data_type]
    out = np.empty(len(attr.data)*width, dtype)
    attr.data.foreach_get(prop, out)
    return out.reshape(-1, width)


def groups(mesh):
    return sculpt_handoff.groups(mesh) if mesh.attributes.get(GROUP) else [0]*len(mesh.polygons)


def signature(project, parts, store):
    h = hashlib.sha256()
    def add(data):
        h.update(json.dumps(data, sort_keys=True, allow_nan=False).encode())
    add([project.reference_scope, project.state["active"], store["generation"]])
    schemas = {}
    for obj in parts:
        me = obj.data
        if (obj.vertex_groups or me.has_custom_normals or obj.animation_data or me.animation_data
                or any(slot.link != 'DATA' for slot in obj.material_slots)
                or min(obj.scale) <= 0 or obj.matrix_world.to_3x3().determinant() <= 0
                or obj.rigid_body or obj.instance_type != 'NONE' or me.use_fake_user
                or obj.use_fake_user or any(len(p.vertices)>64 for p in me.polygons)):
            raise ToolError(UNSAFE)
        add([obj.name, obj.session_uid, me.session_uid, obj.get("chisel_mask"), obj.get("chisel_stamp"),
             obj.get(sculpt_masks.KEY), me.get(sculpt_masks.DATA), sculpt_masks.topology(me),
             [list(r) for r in obj.matrix_world], [c.session_uid for c in obj.users_collection],
             [s.material.session_uid if s.material else None for s in obj.material_slots],
             [p.material_index for p in me.polygons], groups(me),
             sculpt_guard.revision(project, obj, *sculpting.mesh_surface_arrays(me))])
        for attr in me.attributes:
            if attr.name in _INTERNAL:
                continue
            schema = attr.domain, attr.data_type
            if schema != schemas.setdefault(attr.name, schema):
                raise ToolError(UNSAFE)
            add([attr.name, schema])
            h.update(values(attr).tobytes())
    return h.hexdigest()


def remapped(parts):
    # Reserve every original ID before allocating one for a conflicting source.
    chunks = [groups(o.data) for o in parts]
    reserved = {g for chunk in chunks for g in chunk}
    used, result, fresh = set(), [], 1
    for chunk in chunks:
        mapping = {}
        for g in sorted(set(chunk)):
            if g and g in used:
                while fresh in reserved:
                    fresh += 1
                mapping[g] = fresh
                reserved.add(fresh)
            used.add(g)
        result.extend(mapping.get(g, g) for g in chunk)
    return result


def material(obj, face):
    return obj.material_slots[face.material_index].material if obj.material_slots else None


def verify(parts, joined):
    me = joined.data
    targets = {"POINT": "vertices", "EDGE": "edges", "FACE": "polygons", "CORNER": "loops"}
    offset = dict.fromkeys(targets, 0)
    for obj in parts:
        src = obj.data
        v, e, f = offset['POINT'], offset['EDGE'], offset['FACE']
        if any(((obj.matrix_world @ p.co) - (joined.matrix_world @ me.vertices[v+p.index].co)).length > 1e-6
               for p in src.vertices):
            raise ToolError("Join would lose coordinate precision.")
        for edge in src.edges:
            if sorted(me.edges[e+edge.index].vertices) != sorted(i+v for i in edge.vertices):
                raise ToolError(UNSAFE)
        for face in src.polygons:
            actual = me.polygons[f+face.index]
            if (list(actual.vertices) != [i+v for i in face.vertices]
                    or material(obj, face) != material(joined, actual) or face.use_smooth != actual.use_smooth):
                raise ToolError(UNSAFE)
        for attr in src.attributes:
            if attr.name in _INTERNAL:
                continue
            dest = me.attributes.get(attr.name)
            if not dest or (attr.domain,attr.data_type)!=(dest.domain,dest.data_type):
                raise ToolError(UNSAFE)
            k = offset[attr.domain]
            if not np.array_equal(values(attr), values(dest)[k:k+len(attr.data)]):
                raise ToolError(UNSAFE)
        if not src.attributes.get('.sculpt_mask') and me.attributes.get('.sculpt_mask'):
            if values(me.attributes['.sculpt_mask'])[v:v+len(src.vertices)].any():
                raise ToolError(UNSAFE)
        for domain, key in targets.items():
            offset[domain] += len(getattr(src, key))
    if any(len(getattr(me, key)) != offset[domain] for domain,key in targets.items()):
        raise ToolError(UNSAFE)


@contextmanager
def candidate(parts):
    copies, meshes = [], []
    view = bpy.context.view_layer
    previous = view.objects.active
    selected = list(bpy.context.selected_objects)
    try:
        for obj in selected:
            obj.select_set(False)
        for part in parts:
            tmp = part.copy()
            copies.append(tmp)
            tmp.data = part.data.copy()
            meshes.append(tmp.data)
            bpy.context.scene.collection.objects.link(tmp)
            tmp.select_set(True)
        view.objects.active = copies[0]
        view.update()
        if bpy.ops.object.join() != {'FINISHED'}:
            raise ToolError(UNSAFE)
        joined = copies[0]
        verify(parts, joined)
        result = joined.data
        if result.attributes.get(GROUP):
            result.attributes[GROUP].data.foreach_set("value", remapped(parts))
        bpy.data.objects.remove(joined, do_unlink=True)
        view.update()
        yield result
    finally:
        for tmp in copies:
            try:
                bpy.data.objects.remove(tmp, do_unlink=True)
            except ReferenceError:
                pass  # consumed by Blender Join
        for me in meshes:
            try:
                if not me.users:
                    bpy.data.meshes.remove(me)
            except ReferenceError:
                pass
        view.update()
        for obj in selected:
            try:
                obj.select_set(True)
            except ReferenceError:
                pass
        try:
            view.objects.active = previous
        except ReferenceError:
            view.objects.active = parts[0]
