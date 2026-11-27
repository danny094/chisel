# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Higher-level shaping tools so agents need no own geometry math:
place_on_surface, check_overlaps, profile_extrude (extrude/lathe) and scatter."""

import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from .blender_ops import (ToolError, _half_cylinder, _prism, apply_all_modifiers, ensure_object_mode, get_object,
                          link_object, material_set, mesh_modify, mesh_objects, prepare_name, r3, scene, tri_count,
                          world_bbox)

# side -> (ray direction, plane axes (u, v) as world axis indices)
SIDES = {
    "top": (Vector((0, 0, -1)), (0, 1)),
    "bottom": (Vector((0, 0, 1)), (0, 1)),
    "front": (Vector((0, 1, 0)), (0, 2)),
    "back": (Vector((0, -1, 0)), (0, 2)),
    "side": (Vector((-1, 0, 0)), (1, 2)),
    "left": (Vector((1, 0, 0)), (1, 2)),
}


def _side(name):
    if name not in SIDES:
        raise ToolError(f"from must be one of {', '.join(SIDES)}")
    return SIDES[name]


def world_bvh(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    try:
        mw = obj.matrix_world
        verts = [mw @ v.co for v in me.vertices]
        polys = [tuple(p.vertices) for p in me.polygons]
    finally:
        ev.to_mesh_clear()
    return BVHTree.FromPolygons(verts, polys, all_triangles=False)


def _ray_origin(direction, axes, u, v, lo, hi):
    origin = Vector((0.0, 0.0, 0.0))
    origin[axes[0]], origin[axes[1]] = u, v
    depth_axis = ({0, 1, 2} - set(axes)).pop()
    margin = (hi - lo).length + 1.0
    origin[depth_axis] = (hi[depth_axis] + margin) if direction[depth_axis] < 0 else (lo[depth_axis] - margin)
    return origin


def _cast(bvh, direction, axes, u, v, lo, hi):
    origin = _ray_origin(direction, axes, u, v, lo, hi)
    hit, normal, _, _ = bvh.ray_cast(origin, direction, (hi - lo).length * 3 + 10)
    if hit is None:
        return None, None
    if normal.dot(direction) > 0:  # hit a back face: flip so the normal faces the ray
        normal = -normal
    return hit, normal.normalized()


# --------------------------------------------------------------- placement
def place_on_surface(object, target, at, side="top", align=False, offset=0.0, sink=0.0):
    """Drop `object` onto `target` along an axis; returns the contact point."""
    ensure_object_mode()
    obj = get_object(object)
    tgt = get_object(target, mesh=True)
    direction, axes = _side(side)
    bpy.context.view_layer.update()
    lo, hi = world_bbox([tgt])
    hit, normal = _cast(world_bvh(tgt), direction, axes, float(at[0]), float(at[1]), lo, hi)
    if hit is None:
        raise ToolError(f"No surface of {target} at {list(at)} seen from {side}. Target spans "
                        f"{r3([lo[axes[0]], hi[axes[0]]], 3)} x {r3([lo[axes[1]], hi[axes[1]]], 3)} in that plane.")
    if align:
        obj.rotation_euler = normal.to_track_quat("Z", "Y").to_euler()
    bpy.context.view_layer.update()
    olo, ohi = world_bbox([obj])
    # contact point of the object: center of its bbox face that points along the ray
    contact = (olo + ohi) / 2
    depth_axis = ({0, 1, 2} - set(axes)).pop()
    contact[depth_axis] = olo[depth_axis] if direction[depth_axis] < 0 else ohi[depth_axis]
    height = (ohi - olo)[depth_axis]
    shift = hit - contact
    shift += normal * float(offset) + direction * (float(sink) * height)
    obj.location = obj.location + shift
    obj["chisel_on"] = tgt.name
    bpy.context.view_layer.update()
    return {"object": obj.name, "contact": r3(hit, 3), "normal": r3(normal, 3), "location": r3(obj.location, 3)}


def check_overlaps(objects=None, exclude=None, limit=20, include_attached=False, include_same_group=False):
    """Report mesh pairs whose surfaces intersect (bbox prefilter, then BVH)."""
    bpy.context.view_layer.update()
    all_meshes = mesh_objects()
    skip = set(exclude or [])
    focus = [get_object(n, mesh=True) for n in objects] if objects else all_meshes
    boxes = {o.name: world_bbox([o]) for o in all_meshes}
    trees = {}
    found, checked = [], set()
    for a in focus:
        if a.name in skip:
            continue
        for b in all_meshes:
            if b is a or b.name in skip or (b.name, a.name) in checked:
                continue
            checked.add((a.name, b.name))
            (alo, ahi), (blo, bhi) = boxes[a.name], boxes[b.name]
            if any(ahi[i] < blo[i] or bhi[i] < alo[i] for i in range(3)):
                continue
            if not include_attached and (a.get("chisel_on") == b.name or b.get("chisel_on") == a.name):
                continue
            if not include_same_group and _group(a) and _group(a) == _group(b):
                continue  # parts of one component (door + planks) touch on purpose
            ta = trees.get(a.name) or trees.setdefault(a.name, world_bvh(a))
            tb = trees.get(b.name) or trees.setdefault(b.name, world_bvh(b))
            pairs = ta.overlap(tb)
            if pairs:
                found.append({"a": a.name, "b": b.name, "intersecting_faces": len(pairs),
                              "group_a": _group(a), "group_b": _group(b)})
    found.sort(key=lambda f: -f["intersecting_faces"])
    return {"overlaps": found[:limit], "total": len(found),
            "note": "Not checked: scatter/place_on_surface parts against their target, and parts of the same "
                    "group (include_same_group to see them). "
                    "Other intended overlaps (a door set into a wall) are normal; look for unintended ones."}


def _group(obj):
    names = [c.name for c in obj.users_collection if c != scene().collection]
    return names[0] if names else None


# --------------------------------------------------------------- profiles
def _smooth(points, resolution, closed):
    """Catmull-Rom subdivision of a 2D polyline."""
    if resolution <= 0 or len(points) < 3:
        return points
    pts = [Vector(p) for p in points]
    n = len(pts)
    out = []
    count = n if closed else n - 1
    for i in range(count):
        p0 = pts[(i - 1) % n] if (closed or i > 0) else pts[i]
        p1, p2 = pts[i], pts[(i + 1) % n]
        p3 = pts[(i + 2) % n] if (closed or i + 2 < n) else p2
        for k in range(resolution + 1):
            if k == resolution and (closed or i < count - 1):
                break
            t = k / resolution
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    return [(p.x, p.y) for p in out]


PLANES = {  # plane -> (u axis, v axis, extrude axis)
    "xz": (0, 2, 1),  # outline seen from the front, extruded toward +Y
    "yz": (1, 2, 0),  # seen from the side, extruded toward +X
    "xy": (0, 1, 2),  # seen from the top, extruded up
}


def profile_extrude(name, points, mode="extrude", plane="xz", depth=0.2, mirror=False, smooth=0, segments=32,
                    location=(0, 0, 0), rotation_deg=(0, 0, 0), material=None, modifiers=None, group=None,
                    replace=False, shade_smooth=None):
    """2D outline -> solid. extrude: thickness `depth`; lathe: spin around the v axis (vases, columns)."""
    ensure_object_mode()
    prepare_name(name, replace)
    pts = [tuple(map(float, p[:2])) for p in points]
    if len(pts) < 2:
        raise ToolError("points needs at least 2 [u, v] pairs")
    if mirror:  # points describe the half with u <= 0; mirror onto u >= 0
        pts = pts + [(-u, v) for u, v in reversed(pts) if abs(u) > 1e-6]
    bm = bmesh.new()
    if mode == "lathe":
        prof = _smooth(pts, int(smooth), closed=False)
        verts = [bm.verts.new((abs(u), 0.0, v)) for u, v in prof]
        edges = [bm.edges.new((verts[i], verts[i + 1])) for i in range(len(verts) - 1)]
        bmesh.ops.spin(bm, geom=verts + edges, cent=(0, 0, 0), axis=(0, 0, 1), angle=math.tau,
                       steps=max(3, int(segments)), use_merge=True)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        for loop in ([e for e in bm.edges if e.is_boundary],):
            if loop:
                bmesh.ops.holes_fill(bm, edges=loop, sides=1000)
        smooth_default = True
    elif mode == "extrude":
        if len(pts) < 3:
            raise ToolError("extrude needs at least 3 points")
        prof = _smooth(pts, int(smooth), closed=True)
        ua, va, wa = PLANES.get(plane, (None, None, None))
        if ua is None:
            raise ToolError("plane must be xz, yz or xy")
        ring = []
        for u, v in prof:
            co = [0.0, 0.0, 0.0]
            co[ua], co[va] = u, v
            ring.append(bm.verts.new(co))
        face = bm.faces.new(ring)
        bmesh.ops.recalc_face_normals(bm, faces=[face])
        res = bmesh.ops.extrude_face_region(bm, geom=[face])
        moved = [g for g in res["geom"] if isinstance(g, bmesh.types.BMVert)]
        shift = [0.0, 0.0, 0.0]
        shift[wa] = float(depth)
        bmesh.ops.translate(bm, verts=moved, vec=shift)
        bmesh.ops.translate(bm, verts=bm.verts, vec=[-x / 2 for x in shift])  # centered on the plane
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        smooth_default = False
    else:
        bm.free()
        raise ToolError("mode must be extrude or lathe")
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    use_smooth = smooth_default if shade_smooth is None else shade_smooth
    me.polygons.foreach_set("use_smooth", [use_smooth] * len(me.polygons))
    obj = bpy.data.objects.new(name, me)
    link_object(obj, group)
    obj.location = location
    obj.rotation_euler = [math.radians(a) for a in rotation_deg]
    return _finish(obj, material, modifiers)


def _finish(obj, material, modifiers):
    result = {"object": obj.name}
    if modifiers:
        result["modifiers"] = mesh_modify(obj.name, modifiers)["applied"]
    if material:
        result["material"] = material_set(obj.name, **material)["material"]
    bpy.context.view_layer.update()
    result.update(verts=len(obj.data.vertices), tris=tri_count(obj.data), dimensions=r3(obj.dimensions, 3))
    return result


# ----------------------------------------------------------------- scatter
def _instance_geometry(kind, detail):
    bm = bmesh.new()
    if kind == "cube":
        bmesh.ops.create_cube(bm, size=1.0)
    elif kind == "half_cylinder":
        _half_cylinder(bm, 1.0, detail)
    elif kind == "cylinder":
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=detail, radius1=0.5, radius2=0.5, depth=1)
    elif kind == "cone":
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=detail, radius1=0.5, radius2=0, depth=1)
    elif kind == "ico_sphere":
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.5)
    elif kind in ("wedge", "prism"):
        _prism(bm, 1.0, wedge=kind == "wedge")
    else:
        bm.free()
        raise ToolError("instance kind must be cube, half_cylinder, cylinder, cone, ico_sphere, wedge or prism")
    verts = [v.co.copy() for v in bm.verts]
    faces = [[v.index for v in f.verts] for f in bm.faces]
    bm.free()
    return verts, faces


def scatter(name, target, side="top", pattern="random", count=20, spacing=(0.3, 0.3), stagger=True,
            region=None, instance=None, size_jitter=0.0, rotation_jitter_deg=0.0, tilt_deg=0.0, align=True,
            offset=0.0, min_distance=0.0, min_facing=0.25, avoid=None, seed=0, material=None, modifiers=None,
            group=None, replace=False):
    """Place many small instances on a target surface and merge them into ONE object.

    Rays are cast from `side` over a grid or random points in `region` ([u_min, v_min, u_max, v_max] in the
    plane of that side). Instances align their Z to the surface normal and their X to the plane's u axis
    (for roof tiles running down the slope use side=top on a roof whose ridge runs along Y)."""
    ensure_object_mode()
    prepare_name(name, replace)
    tgt = get_object(target, mesh=True)
    direction, axes = _side(side)
    bpy.context.view_layer.update()
    lo, hi = world_bbox([tgt])
    if region:
        u0, v0, u1, v1 = map(float, region)
    else:
        u0, v0, u1, v1 = lo[axes[0]], lo[axes[1]], hi[axes[0]], hi[axes[1]]
    inst = dict(instance or {})
    kind = inst.get("kind", "cube")
    size = Vector(inst.get("size", (0.2, 0.2, 0.1)))
    base_verts, base_faces = _instance_geometry(kind, {"low": 8, "medium": 12, "high": 24}.get(inst.get("detail"), 12))
    rng = random.Random(seed)
    bvh = world_bvh(tgt)
    avoid_trees = [world_bvh(get_object(n, mesh=True)) for n in (avoid or [])]
    keep_clear = max(size) * 0.6 + 0.02  # instance must not reach into avoided objects

    samples = []
    if pattern == "grid":
        su, sv = map(float, spacing)
        if su <= 0 or sv <= 0:
            raise ToolError("spacing must be > 0")
        rows = int((v1 - v0) / sv + 1e-6) + 1
        cols = int((u1 - u0) / su + 1e-6) + 1
        if rows * cols > 6000:
            raise ToolError(f"grid would cast {rows * cols} rays; use a larger spacing or a smaller region")
        for r in range(rows):
            shift = su / 2 if (stagger and r % 2) else 0.0
            for c in range(cols):
                u = u0 + c * su + shift
                if u <= u1 + 1e-6:
                    samples.append((u, v0 + r * sv))
    elif pattern == "random":
        tries = max(1, int(count)) * 8
        for _ in range(tries):
            samples.append((rng.uniform(u0, u1), rng.uniform(v0, v1)))
    else:
        raise ToolError("pattern must be grid or random")

    u_axis = Vector((0, 0, 0))
    u_axis[axes[0]] = 1.0
    placed_points, verts, faces = [], [], []
    for u, v in samples:
        if pattern == "random" and len(placed_points) >= int(count):
            break
        hit, normal = _cast(bvh, direction, axes, u, v, lo, hi)
        if hit is None or -normal.dot(direction) < min_facing:
            continue
        if min_distance and any((hit - p).length < min_distance for p in placed_points):
            continue
        if any(t.find_nearest(hit, keep_clear)[0] is not None for t in avoid_trees):
            continue
        placed_points.append(hit)
        z = normal if align else Vector((0, 0, 1))
        x = (u_axis - z * u_axis.dot(z))
        if x.length < 1e-6:
            x = Vector((1, 0, 0)) - z * z.x
        x.normalize()
        y = z.cross(x)
        frame = Matrix((x, y, z)).transposed()
        rot = frame @ Matrix.Rotation(math.radians(rng.uniform(-rotation_jitter_deg, rotation_jitter_deg)), 3, "Z") \
            @ Matrix.Rotation(math.radians(tilt_deg), 3, "Y")
        scale = size * (1.0 + rng.uniform(-size_jitter, size_jitter))
        m = Matrix.Translation(hit + normal * float(offset)) @ rot.to_4x4() @ Matrix.Diagonal(scale).to_4x4()
        base = len(verts)
        verts += [m @ co for co in base_verts]
        faces += [[base + i for i in f] for f in base_faces]
    if not verts:
        raise ToolError(f"Nothing placed: no rays hit {target} from {side} inside region "
                        f"{r3([u0, v0, u1, v1], 3)}. Target spans {r3([lo[axes[0]], lo[axes[1]], hi[axes[0]], hi[axes[1]]], 3)}.")
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.update()
    obj = bpy.data.objects.new(name, me)
    obj["chisel_on"] = tgt.name  # sits on purpose in/on the target: check_overlaps skips this pair
    link_object(obj, group)
    result = _finish(obj, material, modifiers)
    result["instances"] = len(placed_points)
    return result
