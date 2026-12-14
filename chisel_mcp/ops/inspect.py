# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Reading the scene: scene_inspect, mesh_analyze, stats."""

import math

import bpy
import numpy as np
from mathutils import kdtree

from .base import ToolError, get_object, mesh_arrays, mesh_objects, r3, scene, tri_count, world_bbox

def scene_inspect(project=None):
    from .. import mask_objects
    objects = []
    hidden = set(project.hidden_objects()) if project is not None else set()
    for o in scene().objects:
        item = {
            "name": o.name,
            "type": o.type,
            "location": r3(o.location),
            # the rotation Blender really uses (quaternion / axis-angle objects ignore rotation_euler)
            "rotation_deg": r3([math.degrees(a) for a in (o.rotation_euler if o.rotation_mode == "XYZ"
                                                          else o.matrix_basis.to_3x3().to_euler("XYZ"))], 2),
            "scale": r3(o.scale),
            "dimensions": r3(o.dimensions),
            "visible": o.visible_get(),
        }
        groups = [c.name for c in o.users_collection if c != scene().collection]
        if groups:
            item["group"] = groups[0]
        if o.parent:
            item["parent"] = o.parent.name
        if o.name in hidden:
            item["hidden_in_viewer"] = True
        if project is not None and mask_objects.is_mask(o):
            item.update(mask_objects.object_info(o, project) or {})
            item["group"] = (item.get("user_mask") or {}).get("folder") or item.get("group")
        if o.type == "MESH":
            me = o.data
            item.update(
                verts=len(me.vertices),
                tris=tri_count(me),
                modifiers=[m.type for m in o.modifiers],
                materials=[s.material.name for s in o.material_slots if s.material],
            )
        objects.append(item)
    lo, hi = world_bbox(mesh_objects())
    result = {
        "objects": objects,
        "scene_bounds": {"min": r3(lo), "max": r3(hi), "size": r3(hi - lo)},
        "units": "meters, Z up, front view looks along +Y (front side is -Y)",
        "animations": [a.name for a in bpy.data.actions],
        "frame_range": [scene().frame_start, scene().frame_end],
    }
    shown_hidden = sorted(hidden & {o["name"] for o in objects})
    if shown_hidden:
        result["hidden_in_viewer"] = {
            "objects": shown_hidden,
            "note": "The person hid these in the viewer to look at the rest. They still exist in Blender and in "
                    "exports. Only the person can show them again; do not delete them unless asked."}
    return result


def _components(n, edges, used):
    if n == 0:
        return 0
    labels = np.arange(n)
    if len(edges):
        a, b = edges[:, 0], edges[:, 1]
        for _ in range(64):
            la, lb = labels[a], labels[b]
            if np.array_equal(la, lb):
                break
            m = np.minimum(la, lb)
            np.minimum.at(labels, la, m)
            np.minimum.at(labels, lb, m)
            while True:
                jumped = labels[labels]
                if np.array_equal(jumped, labels):
                    break
                labels = jumped
    return int(len(np.unique(labels[used]))) if len(used) else 0


def _symmetry_x(co, diag):
    if len(co) < 3:
        return None
    center_x = (co[:, 0].min() + co[:, 0].max()) / 2.0
    rng = np.random.default_rng(0)
    pool = co if len(co) <= 200_000 else co[rng.choice(len(co), 200_000, replace=False)]
    tree = kdtree.KDTree(len(pool))
    for i, p in enumerate(pool):
        tree.insert(p, i)
    tree.balance()
    sample = pool if len(pool) <= 4000 else pool[rng.choice(len(pool), 4000, replace=False)]
    tol = max(diag * 0.01, 1e-6)
    hits = 0
    for p in sample:
        mirrored = (2 * center_x - p[0], p[1], p[2])
        _, _, dist = tree.find(mirrored)
        hits += dist is not None and dist <= tol
    return round(100.0 * hits / len(sample), 1)


def analyze_object(o):
    me = o.data
    co, edges = mesh_arrays(me)
    n = len(co)
    loop_edges = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("edge_index", loop_edges)
    counts = np.bincount(loop_edges, minlength=len(me.edges)) if len(me.edges) else np.zeros(0)
    loop_verts = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", loop_verts)
    used = np.unique(loop_verts)
    in_edges = np.unique(edges) if len(edges) else np.zeros(0, dtype=np.int64)
    diag = float(np.linalg.norm(co.max(0) - co.min(0))) if n else 0.0
    boundary = int((counts == 1).sum())
    non_manifold = int((counts > 2).sum())
    return {
        "object": o.name,
        "verts": n,
        "tris": tri_count(me),
        "dimensions": r3(o.dimensions),
        "boundary_edges": boundary,
        "non_manifold_edges": non_manifold,
        "wire_edges": int((counts == 0).sum()),
        "loose_verts": int(n - len(np.union1d(in_edges, used))),
        "parts": _components(n, edges, used),
        "watertight": boundary == 0 and non_manifold == 0,
        "symmetry_x_percent": _symmetry_x(co, diag),
    }


def mesh_analyze(object=None):
    objs = [get_object(object, mesh=True)] if object else mesh_objects()
    if not objs:
        raise ToolError("No visible mesh objects in the scene")
    return {"objects": [analyze_object(o) for o in objs]}


def quick_stats():
    objs = mesh_objects()
    lo, hi = world_bbox(objs)
    return {
        "objects": len(objs),
        "verts": sum(len(o.data.vertices) for o in objs),
        "tris": sum(tri_count(o.data) for o in objs),
        "size": r3(hi - lo, 3),
    }
