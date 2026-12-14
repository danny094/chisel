# SPDX-License-Identifier: AGPL-3.0-or-later
"""Carry strand controls across a brush deformation in the original triangle frames."""

import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def _frame(triangle):
    a, b, c = triangle
    u, v = b - a, c - a
    n = np.cross(u, v)
    length = np.linalg.norm(n)
    if length <= 1e-16:
        raise ValueError("Die Strangfläche enthält ein entartetes Dreieck.")
    return np.column_stack((u, v, n / length))


def _cubic(graph, edge, t):
    a, b, h1, h2 = edge
    u = 1 - t
    return (u**3 * np.asarray(graph["nodes"][a][:3]) + 3*u*u*t*np.asarray(h1)
            + 3*u*t*t*np.asarray(h2) + t**3*np.asarray(graph["nodes"][b][:3]))


def transport(graph, before, after, cast):
    """Only same-topology position edits with verified surface correspondence."""
    _, _, scale, old_pos, triangles = before
    _, _, new_scale, new_pos, new_triangles = after
    if old_pos.shape != new_pos.shape or not np.array_equal(triangles, new_triangles):
        raise ValueError("Die Topologie der Strangfläche wurde geändert.")
    old_tree = BVHTree.FromPolygons(old_pos.tolist(), triangles.tolist(), all_triangles=True)
    new_tree = BVHTree.FromPolygons(new_pos.tolist(), triangles.tolist(), all_triangles=True)
    n = Vector(graph["normal"])

    def mapping(index):
        ids = triangles[index]
        a, b = old_pos[ids].astype(float), new_pos[ids].astype(float)
        transform = _frame(b) @ np.linalg.inv(_frame(a))
        return a[0], b[0], transform

    anchors = [mapping(cast(old_tree,node[:3],n,scale)[1]) for node in graph["nodes"]]

    def place(point, index):
        a, b, transform = anchors[index]
        return (b + transform @ (np.asarray(point)-a)).tolist()

    direction = anchors[0][2] @ np.asarray(n)
    direction /= np.linalg.norm(direction)
    result = {
        **graph,
        "normal": direction.tolist(),
        "nodes": [[*place(v[:3],i),v[3]] for i,v in enumerate(graph["nodes"])],
        "edges": [[a,b,place(h1,a),place(h2,b)] for a,b,h1,h2 in graph["edges"]],
    }

    # Fail closed if projection now finds a different sheet. Compare at matching parameters
    # against the deformed original triangles, allowing only a neighboring triangle at seams.
    new_n = Vector(direction)
    for old_edge,new_edge in zip(graph["edges"],result["edges"]):
        for t in np.linspace(0,1,41):
            loc, i = cast(old_tree,_cubic(graph,old_edge,t),n,scale)
            point, j = cast(new_tree,_cubic(result,new_edge,t),new_n,new_scale)
            a,b,transform = mapping(i)
            expected = b + transform @ (np.asarray(loc)-a)
            if not set(triangles[i]).intersection(triangles[j]) or np.linalg.norm(np.asarray(point)-expected) > new_scale*0.012:
                raise ValueError("Die verformte Strangfläche ist nicht eindeutig.")
    return result
