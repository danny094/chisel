# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""How much of a model the person's masks cover (part of masks_list), so an agent sees what a net made from them
would leave out ("the bucket is not masked yet") instead of silently dropping it.

Points are spread evenly over the model's surface (by area); a point counts as covered when a mask lies within
reach (the flat cage faces stand off a curved surface a little, so the reach grows with the cage's edge length).
Uncovered points are grouped by a coarse grid into areas with position words."""

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SAMPLES = 20000
MIN_SHARE = 0.015  # uncovered areas smaller than 1.5 % of the surface are not listed
GRID = 20          # grid cells along the model's longest side for grouping uncovered points


def coverage(masks, lies_on, samples=SAMPLES):
    """{object name: report} for every object masks lie on"""
    by_obj = {}
    for m in masks:
        name = lies_on.get(m["id"])
        if name and m["verts"] and m["faces"]:
            by_obj.setdefault(name, []).append(m)
    out = {}
    for name, ms in by_obj.items():
        obj = bpy.data.objects.get(name)
        if obj is not None and obj.type == "MESH" and obj.data.polygons:
            out[name] = _report(obj, ms, samples)
    return out


def _surface_points(obj, samples):
    me = obj.data
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    tri = np.empty(n * 3, dtype=np.int32)
    me.loop_triangles.foreach_get("vertices", tri)
    tri = tri.reshape(-1, 3)
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    M = np.array(obj.matrix_world)
    co = co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
    a, b, c = co[tri[:, 0]], co[tri[:, 1]], co[tri[:, 2]]
    area = 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)
    total = float(area.sum())
    rng = np.random.default_rng(0)
    pick = rng.choice(n, size=samples, p=area / total) if total > 0 else np.arange(min(n, samples))
    u, v = rng.random(len(pick)), rng.random(len(pick))
    flip = u + v > 1
    u[flip], v[flip] = 1 - u[flip], 1 - v[flip]
    pts = a[pick] + (b[pick] - a[pick]) * u[:, None] + (c[pick] - a[pick]) * v[:, None]
    return pts, total, co.min(axis=0), co.max(axis=0)


def _mask_tree(masks):
    verts, faces, lengths = [], [], []
    for m in masks:
        base = len(verts)
        verts += [Vector(v) for v in m["verts"]]
        for f in m["faces"]:
            faces.append(tuple(base + i for i in f))
            for k in range(len(f)):
                lengths.append((Vector(m["verts"][f[k]]) - Vector(m["verts"][f[(k + 1) % len(f)]])).length)
    median = sorted(lengths)[len(lengths) // 2] if lengths else 0.01
    reach = min(max(0.35 * median, 0.003), 0.03)
    return BVHTree.FromPolygons(verts, faces), reach


def _where(center, lo, hi):
    from .mask_objects import SIDE_EPS
    size = np.maximum(hi - lo, 1e-9)
    rel = (center - lo) / size
    side = "left" if center[0] > SIDE_EPS else "right" if center[0] < -SIDE_EPS else "middle"
    height = "bottom" if rel[2] < 1 / 3 else "top" if rel[2] > 2 / 3 else "middle height"
    depth = "front" if rel[1] < 1 / 3 else "back" if rel[1] > 2 / 3 else ""
    return " ".join(w for w in (height, depth, side if side != "middle" else "center") if w)


def _groups(pts, cell):
    keys = np.floor(pts / cell).astype(np.int64)
    cells = {}
    for i, k in enumerate(map(tuple, keys)):
        cells.setdefault(k, []).append(i)
    seen, out = set(), []
    for start in cells:
        if start in seen:
            continue
        stack, members = [start], []
        seen.add(start)
        while stack:
            k = stack.pop()
            members += cells[k]
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for dz in (-1, 0, 1):
                        nb = (k[0] + dx, k[1] + dy, k[2] + dz)
                        if nb in cells and nb not in seen:
                            seen.add(nb)
                            stack.append(nb)
        out.append(members)
    return out


_DIRS = [Vector(d).normalized() for d in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1),
                                          (1, 1, 1), (-1, -1, 1), (1, -1, -1), (-1, 1, -1), (1, -1, 1), (-1, 1, 1),
                                          (1, 1, -1), (-1, -1, -1))]


def _outside(obj, pts):
    """which points can be seen from outside (a ray in one of 14 directions gets away). Generated models are often
    double-walled or full of inner shells; nobody masks those, so they must not count as 'unmasked'."""
    model = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())
    inv = np.array(obj.matrix_world.inverted())
    local = pts @ inv[:3, :3].T + inv[:3, 3]
    eps = 1e-4
    seen = np.zeros(len(pts), dtype=bool)
    for i, p in enumerate(local):
        p = Vector(p)
        for d in _DIRS:
            if model.ray_cast(p + d * eps, d)[0] is None:
                seen[i] = True
                break
    return seen


def _report(obj, masks, samples):
    pts, total, lo, hi = _surface_points(obj, samples)
    outside = _outside(obj, pts)
    hidden = 1 - float(outside.mean()) if len(pts) else 0.0
    pts = pts[outside]
    tree, reach = _mask_tree(masks)
    covered = np.zeros(len(pts), dtype=bool)
    for i, p in enumerate(pts):
        hit = tree.find_nearest(Vector(p), reach)
        covered[i] = hit[0] is not None
    share = float(covered.mean()) if len(pts) else 0.0
    total *= 1 - hidden  # from here on: the surface seen from outside
    rep = {"masked_percent": round(100 * share, 1), "outer_surface_cm2": round(total * 1e4, 1),
           "inner_surface_percent": round(100 * hidden, 1), "masks": [m["name"] for m in masks],
           "reach_mm": round(reach * 1000, 1)}
    free = pts[~covered]
    areas = []
    if len(free):
        cell = float(max(hi - lo)) / GRID or 0.01
        for members in _groups(free, cell):
            part = len(members) / len(pts)
            if part < MIN_SHARE:
                continue
            g = free[members]
            glo, ghi = g.min(axis=0), g.max(axis=0)
            center = (glo + ghi) / 2
            areas.append({"where": _where(center, lo, hi), "percent": round(100 * part, 1),
                          "area_cm2": round(part * total * 1e4, 1),
                          "center": [round(float(c), 4) for c in center],
                          "size": [round(float(c), 4) for c in ghi - glo]})
        areas.sort(key=lambda x: -x["percent"])
    rep["unmasked_areas"] = areas[:8]
    if share < 0.98:
        biggest = f"; largest unmasked area: {areas[0]['where']} ({areas[0]['percent']} %)" if areas else ""
        rep["note"] = (f"'{obj.name}': only {rep['masked_percent']} % of the outer surface is masked{biggest}. A net made "
                       f"from these masks leaves the rest out; ask the person before dropping it.")
    return rep
