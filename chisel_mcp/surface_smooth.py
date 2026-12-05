# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""The smoothed copy of a model for the mask binding "Glatt": points lie on the rough shape of the form, not on
every dent of a scan. Taubin smoothing (a step towards the neighbours' mean, then a slightly larger step back) keeps
the size of the form; points on an open border stay. The viewer computes the same surface
(viewer/js/masks/smoothsurface.js): the model welded by position, the same steps, the same number of rounds (stored
with the mask as form_rules.smooth_iter)."""
import bmesh
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

LAMBDA, MU = 0.5, -0.53
WELD = 1e-5  # m: corners closer than this are one point (the viewer welds its glTF copy the same way)
_cache = {}


def taubin(P, edges, rounds, fixed):
    """P (n, 3) float64, edges (k, 2) unique pairs; one round = a LAMBDA and a MU step"""
    n = len(P)
    deg = np.bincount(edges.ravel(), minlength=n).astype(np.float64)
    move = (deg > 0) & ~fixed
    deg[deg == 0] = 1.0
    a, b = edges[:, 0], edges[:, 1]
    for _ in range(rounds):
        for f in (LAMBDA, MU):
            s = np.stack([np.bincount(a, weights=P[b, c], minlength=n) + np.bincount(b, weights=P[a, c], minlength=n)
                          for c in range(3)], axis=1)
            d = s / deg[:, None] - P
            P = P + f * d * move[:, None]
    return P


def welded(co, tris):
    """points closer than WELD become one; returns points, triangles (degenerate ones dropped), edges, border"""
    keys = np.round(co / WELD).astype(np.int64)
    _u, first, inv = np.unique(keys, axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    P = co[first]
    T = inv[tris]
    T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]
    e = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), axis=1)
    edges, count = np.unique(e, axis=0, return_counts=True)
    fixed = np.zeros(len(P), bool)
    fixed[edges[count == 1].ravel()] = True
    return P, T, edges, fixed


def smoothed(co, tris, rounds):
    P, T, edges, fixed = welded(np.asarray(co, np.float64), np.asarray(tris, np.int64))
    return taubin(P, edges, rounds, fixed), T


def tree(obj, rounds):
    """BVH of the smoothed model in world space (cached per object, its mesh and transform, and rounds)"""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    try:
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.transform(obj.matrix_world)
        tris = [[l.vert.index for l in t] for t in bm.calc_loop_triangles()]
        bm.verts.ensure_lookup_table()
        co = np.array([v.co[:] for v in bm.verts], np.float64)
        bm.free()
    finally:
        ev.to_mesh_clear()
    key = (obj.name, int(rounds), len(co), round(float(co.sum()), 9))
    if key not in _cache:
        P, T = smoothed(co, np.array(tris, np.int64).reshape(-1, 3), int(rounds))
        _cache.clear()  # one model at a time is enough
        _cache[key] = BVHTree.FromPolygons([tuple(p) for p in P], [tuple(t) for t in T.tolist()])
    return _cache[key]
