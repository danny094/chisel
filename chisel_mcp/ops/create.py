# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Creating objects: primitives, mesh from data, profiles, scatter, placement, transforms, delete."""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from .base import ToolError, apply_all_modifiers, apply_scale, ensure_object_mode, get_object, mesh_objects, r3, scene, tri_count
from .materials import material_set
from .modify import mesh_modify

DETAIL = {"low": 0, "medium": 1, "high": 2}


def _torus(bm, major, minor, rings, sides):
    verts = []
    for i in range(rings):
        u = 2 * math.pi * i / rings
        for j in range(sides):
            v = 2 * math.pi * j / sides
            r = major + minor * math.cos(v)
            verts.append(bm.verts.new((r * math.cos(u), r * math.sin(u), minor * math.sin(v))))
    for i in range(rings):
        for j in range(sides):
            a = verts[i * sides + j]
            b = verts[((i + 1) % rings) * sides + j]
            c = verts[((i + 1) % rings) * sides + (j + 1) % sides]
            d = verts[i * sides + (j + 1) % sides]
            bm.faces.new((a, b, c, d))


def _prism(bm, s, wedge=False):
    """Gable prism (ridge along X) or wedge (ramp rising toward +Y), centered."""
    h = s / 2.0
    if wedge:
        pts = [(-h, -h, -h), (-h, h, -h), (-h, h, h), (h, -h, -h), (h, h, -h), (h, h, h)]
    else:
        pts = [(-h, -h, -h), (-h, h, -h), (-h, 0, h), (h, -h, -h), (h, h, -h), (h, 0, h)]
    v = [bm.verts.new(p) for p in pts]
    bm.faces.new((v[0], v[1], v[2]))          # -X end
    bm.faces.new((v[3], v[5], v[4]))          # +X end
    bm.faces.new((v[0], v[3], v[4], v[1]))    # bottom
    bm.faces.new((v[1], v[4], v[5], v[2]))    # back slope / back wall
    bm.faces.new((v[0], v[2], v[5], v[3]))    # front slope
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)


def _half_cylinder(bm, s, segments):
    """Half cylinder, axis along X, flat side down (z >= 0): barrel roof tiles, gutters, arches."""
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segments, radius1=s / 2, radius2=s / 2,
                          depth=s)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, "Y"))
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-6, plane_co=(0, 0, 0), plane_no=(0, 0, -1), clear_inner=True)
    boundary = [e for e in bm.edges if e.is_boundary]
    if boundary:
        bmesh.ops.holes_fill(bm, edges=boundary, sides=1000)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)


def link_object(obj, group=None):
    """Link a new object to the scene, optionally into a named group (collection)."""
    if group:
        coll = bpy.data.collections.get(group)
        if coll is None:
            coll = bpy.data.collections.new(group)
        if coll.name not in scene().collection.children:
            scene().collection.children.link(coll)
        coll.objects.link(obj)
    else:
        scene().collection.objects.link(obj)


def prepare_name(name, replace):
    """With replace=True an existing object of that name is removed first."""
    if replace and name and name in scene().objects:
        object_delete(name)


def group_delete(group):
    ensure_object_mode()
    coll = bpy.data.collections.get(group or "")
    if coll is None:
        names = [c.name for c in bpy.data.collections if c.objects and c.name != "Chisel Referenzen"]
        raise ToolError(f"Group '{group}' not found. Groups: {names or 'none'}")
    removed = [o.name for o in list(coll.all_objects)]
    for name in removed:
        object_delete(name)
    bpy.data.collections.remove(coll)
    return {"group": group, "deleted": removed}


def object_add(kind, name=None, location=(0, 0, 0), rotation_deg=(0, 0, 0), scale=(1, 1, 1),
               size=1.0, detail="medium", smooth=True, dimensions=None, material=None, modifiers=None,
               group=None, replace=False):
    ensure_object_mode()
    prepare_name(name, replace)
    d = DETAIL.get(detail, 1)
    bm = bmesh.new()
    r = size / 2.0
    if kind in ("prism", "wedge"):
        _prism(bm, size, wedge=kind == "wedge")
        smooth = False
    elif kind == "half_cylinder":
        _half_cylinder(bm, size, (12, 24, 48)[d])
    elif kind == "pyramid":
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=4, radius1=r * math.sqrt(2),
                              radius2=0.0, depth=size)
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(45), 3, "Z"))
        smooth = False
    elif kind == "cube":
        bmesh.ops.create_cube(bm, size=size)
        smooth = False
    elif kind == "uv_sphere":
        bmesh.ops.create_uvsphere(bm, u_segments=(16, 32, 64)[d], v_segments=(8, 16, 32)[d], radius=r)
    elif kind == "ico_sphere":
        bmesh.ops.create_icosphere(bm, subdivisions=(2, 3, 5)[d], radius=r)
    elif kind in ("cylinder", "cone"):
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=(12, 32, 64)[d],
                              radius1=r, radius2=r if kind == "cylinder" else 0.0, depth=size)
    elif kind == "torus":
        _torus(bm, r * 0.75, r * 0.25, (24, 48, 96)[d], (12, 24, 48)[d])
    elif kind == "monkey":
        bmesh.ops.create_monkey(bm)
        bmesh.ops.scale(bm, vec=(r, r, r), verts=bm.verts)
    elif kind == "plane":
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=r)
        smooth = False
    else:
        bm.free()
        raise ToolError("kind must be one of cube, uv_sphere, ico_sphere, cylinder, cone, torus, monkey, plane, "
                        "prism, wedge, pyramid, half_cylinder")
    me = bpy.data.meshes.new(name or kind.title())
    bm.to_mesh(me)
    bm.free()
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    obj = bpy.data.objects.new(name or kind.title(), me)
    link_object(obj, group)
    obj.location = location
    obj.rotation_euler = [math.radians(a) for a in rotation_deg]
    obj.scale = scale
    if dimensions is not None:
        bpy.context.view_layer.update()
        obj.dimensions = dimensions
    bpy.context.view_layer.update()
    apply_scale(obj)
    result = {"object": obj.name}
    if modifiers:
        result["modifiers"] = mesh_modify(obj.name, modifiers)["applied"]
    if material:
        result["material"] = material_set(obj.name, **material)["material"]
    result.update(verts=len(obj.data.vertices), tris=tri_count(obj.data), dimensions=r3(obj.dimensions, 3))
    return result


def mesh_from_data(name, vertices, faces, location=(0, 0, 0), rotation_deg=(0, 0, 0), smooth=False,
                   material=None, modifiers=None, group=None, replace=False):
    ensure_object_mode()
    prepare_name(name, replace)
    if not vertices or len(vertices) > 20000:
        raise ToolError("vertices must contain 1 to 20000 points")
    count = len(vertices)
    for f in faces:
        if len(f) < 3 or any(not isinstance(i, int) or i < 0 or i >= count for i in f):
            raise ToolError(f"Invalid face {f}: needs >= 3 vertex indices in 0..{count - 1}")
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in vertices], [], [tuple(f) for f in faces])
    if me.validate(verbose=False):
        print("Chisel: mesh_from_data repaired invalid geometry")
    me.update()
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    obj = bpy.data.objects.new(name, me)
    link_object(obj, group)
    obj.location = location
    obj.rotation_euler = [math.radians(a) for a in rotation_deg]
    result = {"object": obj.name}
    if modifiers:
        result["modifiers"] = mesh_modify(obj.name, modifiers)["applied"]
    if material:
        result["material"] = material_set(obj.name, **material)["material"]
    result.update(verts=len(obj.data.vertices), faces=len(obj.data.polygons), dimensions=r3(obj.dimensions, 3))
    return result


def object_transform(name, location=None, rotation_deg=None, scale=None, dimensions=None, apply_transform=False):
    ensure_object_mode()
    obj = get_object(name)
    if location is not None:
        obj.location = location
    if rotation_deg is not None:
        # glTF imports (every generator) rotate in quaternion mode: there rotation_euler is ignored by Blender.
        # Switching the mode keeps the current orientation; then the Euler angles count.
        if obj.rotation_mode != "XYZ":
            obj.rotation_mode = "XYZ"
        obj.rotation_euler = [math.radians(a) for a in rotation_deg]
    if scale is not None:
        obj.scale = scale
    if dimensions is not None:
        obj.dimensions = dimensions
    if apply_transform and obj.type == "MESH":
        # Bake rotation and scale only; the object keeps its position.
        bpy.context.view_layer.update()
        loc, rot, sca = obj.matrix_basis.decompose()
        obj.data.transform(Matrix.LocRotScale(None, rot, sca))
        obj.matrix_basis = Matrix.Translation(loc)
        obj.data.update()
    bpy.context.view_layer.update()
    return {"object": obj.name, "location": r3(obj.location), "dimensions": r3(obj.dimensions)}


def object_duplicate(name, new_name=None, offset=(0, 0, 0)):
    ensure_object_mode()
    src = get_object(name)
    dup = src.copy()
    if src.data is not None:
        dup.data = src.data.copy()
    if new_name:
        dup.name = new_name
    scene().collection.objects.link(dup)
    dup.location = src.location + Vector(offset)
    return {"object": dup.name}


def object_delete(name):
    ensure_object_mode()
    obj = get_object(name)
    data = obj.data
    bpy.data.objects.remove(obj, do_unlink=True)
    if data is not None and getattr(data, "users", 1) == 0 and isinstance(data, bpy.types.Mesh):
        bpy.data.meshes.remove(data)
    return {"deleted": name}


def object_visibility(names, visible):
    """hide (viewport + render) or show objects; hidden ones stay in the file"""
    ensure_object_mode()
    done = []
    for name in names:
        obj = bpy.data.objects.get(name)
        if obj is None:
            raise ToolError(f"No object '{name}'")
        obj.hide_set(not visible)
        obj.hide_viewport = False  # the eye toggle (hide_set) is the one the person also uses
        obj.hide_render = not visible
        done.append(name)
    return {"objects": done, "visible": bool(visible),
            "visible_meshes": [o.name for o in mesh_objects()]}


def object_boolean(target, cutter, operation="difference", keep_cutter=False):
    ensure_object_mode()
    t = get_object(target, mesh=True)
    c = get_object(cutter, mesh=True)
    op = {"difference": "DIFFERENCE", "union": "UNION", "intersect": "INTERSECT"}.get(operation)
    if op is None:
        raise ToolError("operation must be difference, union or intersect")
    mod = t.modifiers.new("chisel_boolean", "BOOLEAN")
    mod.operation = op
    mod.object = c
    try:
        mod.solver = "EXACT"
    except TypeError:
        pass
    apply_all_modifiers(t)
    if not keep_cutter:
        object_delete(c.name)
    return {"object": t.name, "verts": len(t.data.vertices), "tris": tri_count(t.data)}
