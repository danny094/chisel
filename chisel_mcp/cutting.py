# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""part_cut: cut named parts off along a clean line.

The border of a painted or found part runs along triangle edges and zigzags. Before cutting, every border
loop is smoothed along itself (points slide on the surface, never more than about one edge length), so the cut
is a calm line like one drawn by hand. Both sides share the same border points: part_merge or a join closes it
again without a step.
"""

import time

import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from .blender_ops import ToolError, ensure_object_mode

MIN_EDGE = 2e-4  # m: no border point may end up closer than this to a neighbour (sliver edges break remeshers)


def _border_loops(bm, inside):
    """ordered vertex loops along edges between a selected face and an unselected one"""
    edges = [e for e in bm.edges if len(e.link_faces) == 2 and inside[e.link_faces[0].index] != inside[e.link_faces[1].index]]
    adj = {}
    for e in edges:
        a, b = e.verts
        adj.setdefault(a, []).append(b)
        adj.setdefault(b, []).append(a)
    junction = {v for v, nb in adj.items() if len(nb) != 2}  # where border lines meet: they stay put
    used, loops = set(), []

    def walk(s, first):
        chain, prev, cur = [s], s, first
        used.add(frozenset((s, first)))
        while True:
            chain.append(cur)
            if cur in junction or cur is s:
                break
            nxt = [x for x in adj[cur] if x is not prev]
            if not nxt or frozenset((cur, nxt[0])) in used:
                break
            used.add(frozenset((cur, nxt[0])))
            prev, cur = cur, nxt[0]
        return chain

    for s in junction:
        for x in adj[s]:
            if frozenset((s, x)) not in used:
                loops.append((walk(s, x), False))
    for s in adj:
        if s in junction or all(frozenset((s, x)) in used for x in adj[s]):
            continue
        chain = walk(s, adj[s][0])
        if chain[-1] is s:
            loops.append((chain[:-1], True))
        else:
            loops.append((chain, False))
    return loops


def smooth_borders(obj, inside, iterations=20, strength=0.5):
    """slide the border points of the face mask `inside` along the surface into a calm line"""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bm.normal_update()
    ref = bm.copy()
    bvh = BVHTree.FromBMesh(ref)
    loops = _border_loops(bm, inside)
    moved = 0.0
    for loop, closed in loops:
        if len(loop) < 4:
            continue
        start = [v.co.copy() for v in loop]
        lim = [1.5 * sum(e.calc_length() for e in v.link_edges) / len(v.link_edges) for v in loop]
        n = len(loop)
        for _ in range(int(iterations)):
            new = []
            for i, v in enumerate(loop):
                if not closed and i in (0, n - 1):
                    new.append(v.co.copy())
                    continue
                avg = (loop[(i - 1) % n].co + loop[(i + 1) % n].co) / 2
                p = v.co + (avg - v.co) * strength
                d = p - start[i]
                if d.length > lim[i]:
                    p = start[i] + d.normalized() * lim[i]
                hit = bvh.find_nearest(p)
                new.append(hit[0] if hit[0] is not None else p)
            for v, p in zip(loop, new):
                v.co = p
        # a point that came too close to a neighbour (where border lines meet) goes back: no sliver edges
        for _ in range(3):
            back = [i for i, v in enumerate(loop)
                    if any(e.calc_length() < MIN_EDGE for e in v.link_edges) and (v.co - start[i]).length > 0]
            if not back:
                break
            for i in back:
                loop[i].co = start[i]
        moved = max(moved, max((v.co - s).length for v, s in zip(loop, start)))
    ref.free()
    bm.to_mesh(me)
    bm.free()
    me.update()
    return len(loops), moved


def part_cut(project, object, parts, smooth=20, cap=False, name=None):
    from .marking import find_object, part_split
    from .part_regions import part_mask

    t0 = time.time()
    ensure_object_mode()
    obj = find_object(object)
    mask = part_mask(obj, parts)
    if not mask.any():
        raise ToolError("No faces in these parts")
    if mask.all():
        raise ToolError("These parts cover the whole object: nothing would stay behind")
    n_loops, moved = smooth_borders(obj, mask, iterations=smooth) if smooth else (0, 0.0)
    res = part_split(object, parts, name=name, cap=cap)
    res.update({"cut_lines": n_loops, "border_moved_mm": round(1000 * moved, 2),
                "seconds": round(time.time() - t0, 1)})
    res["note"] = ("Cut along a smoothed line; both objects share the border points, so part_merge or a join "
                   "closes it without a step.")
    return res
