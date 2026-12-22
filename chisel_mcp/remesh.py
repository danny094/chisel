# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""remesh_local: even out the triangles in one region of a mesh, the rest stays untouched.

Isotropic remeshing (Botsch & Kobbelt): split long edges, collapse short ones, flip edges toward valence 6,
relax points along the surface and project them back onto the original surface. Long, thin or uneven
triangles (seams, stretched bands, generator output) become even ones of the surrounding size; the shape stays.
Optional light smoothing fades out toward the region's border.
The region: the seam of a part merged with part_merge, a sphere (center + radius, e.g. from a viewer note),
or a vertex group (a painted mask).
"""

import math
import time

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from .blender_ops import ToolError, analyze_object, ensure_object_mode, get_object


def _region(obj, part, center, radius, vertex_group):
    """per vertex weight 0..1 (1 = remesh fully), plus a short description"""
    me = obj.data
    nv = len(me.vertices)
    co = np.empty(nv * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    mw = np.array(obj.matrix_world)
    world = co @ mw[:3, :3].T + mw[:3, 3]
    if vertex_group:
        vg = obj.vertex_groups.get(vertex_group)
        if vg is None:
            raise ToolError(f"{obj.name} has no vertex group '{vertex_group}'")
        w = np.zeros(nv)
        for v in me.vertices:
            for g in v.groups:
                if g.group == vg.index:
                    w[v.index] = g.weight
        return w, f"vertex group {vertex_group}"
    if center is not None:
        if not radius:
            raise ToolError("center needs radius (m)")
        d = np.linalg.norm(world - np.array(center, float), axis=1)
        return np.clip((radius - d) / (0.3 * radius), 0, 1), f"sphere r={radius} m"
    if part:
        names = list(obj.get("chisel_parts", []) or [])
        if part not in names:
            raise ToolError(f"{part} was not merged into {obj.name} (merged: {names or 'none'})")
        idx = names.index(part) + 1
        att = me.attributes.get("chisel_part")
        lab = np.empty(len(me.polygons), dtype=np.int32)
        att.data.foreach_get("value", lab)
        bm = bmesh.new()
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        rim = set()
        for e in bm.edges:
            fs = e.link_faces
            if len(fs) == 2 and {int(lab[fs[0].index]), int(lab[fs[1].index])} == {0, idx}:
                rim.update(v.index for v in e.verts)
        bm.free()
        if not rim:
            raise ToolError(f"No seam of {part} found on {obj.name}")
        P = world[sorted(rim)]
        R = float(np.linalg.norm(P - P.mean(0), axis=1).mean())
        seam = (obj.get("chisel_seams") or {}).get(part)
        gap = float(seam["gap"]) if seam and "gap" in seam else 1.5 * R
        # the band reaches gap into the part; take a margin on both sides
        reach = gap + 0.5 * R
        d = np.full(nv, np.inf)
        for p in P:
            d = np.minimum(d, np.linalg.norm(world - p, axis=1))
        return np.clip((reach - d) / (0.3 * reach), 0, 1), f"seam of {part}"
    raise ToolError("Give part (a merged seam), center + radius, or vertex_group")


def clean_slivers(obj, min_len=1.5e-4, passes=6):
    """Remove edges shorter than min_len (generator output and smoothed borders leave a few; QuadriFlow and
    other remeshers refuse them): collapse where that keeps the mesh manifold, else dissolve the point and
    triangulate the hole. Everything is triangulated first. Returns how many short edges are left."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    # the mesh's own open borders (a cut-out part, the neck of a head) are wanted and stay open;
    # holes that appear while slivers go away are filled
    own = bm.verts.layers.int.new("_chisel_own_border")
    for v in bm.verts:
        v[own] = 1 if v.is_boundary else 0

    def is_own(e):
        return e.verts[0][own] == 1 and e.verts[1][own] == 1

    def fill_new_holes():
        new = [e for e in bm.edges if e.is_boundary and not is_own(e)]
        if not new:
            return
        res = bmesh.ops.holes_fill(bm, edges=new, sides=0)
        bmesh.ops.triangulate(bm, faces=res["faces"])
        # holes_fill skips some small holes: walk each remaining closed loop and close it with one face
        rest = {e for e in bm.edges if e.is_valid and e.is_boundary and not is_own(e)}
        while rest:
            e = rest.pop()
            start, v = e.verts
            loop, prev = [start], e
            while v is not start and len(loop) <= 4096:
                loop.append(v)
                nxt = [x for x in v.link_edges if x is not prev and x.is_boundary and x in rest]
                if len(nxt) != 1:
                    loop = None
                    break
                prev = nxt[0]
                rest.discard(prev)
                v = prev.other_vert(v)
            if loop and len(loop) >= 3:
                try:
                    f = bm.faces.new(loop)
                except ValueError:
                    continue
                bmesh.ops.triangulate(bm, faces=[f])

    left = 0
    for _ in range(passes):
        short = sorted((e for e in bm.edges if e.calc_length() < min_len), key=lambda e: e.calc_length())
        if not short:
            break
        for e in short:
            if not e.is_valid or e.calc_length() >= min_len:
                continue
            a, b = e.verts
            na = {x.other_vert(a) for x in a.link_edges}
            nb = {x.other_vert(b) for x in b.link_edges}
            if len(na & nb) == 2 and len(e.link_faces) == 2:
                bmesh.ops.pointmerge(bm, verts=[a, b], merge_co=(a.co + b.co) / 2)
            else:  # a fold of stacked slivers: take the point with fewer edges out, refill the hole
                v = a if len(a.link_edges) <= len(b.link_edges) else b
                bmesh.ops.dissolve_verts(bm, verts=[v])
                bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
        fill_new_holes()
        left = sum(1 for e in bm.edges if e.calc_length() < min_len)

    def broken():  # an open border is not an error; more than two faces on an edge, or a pinched point, is
        edges = [e for e in bm.edges if len(e.link_faces) != 1 and not e.is_manifold]
        verts = [v for v in bm.verts if not v.is_manifold
                 and (not v.is_boundary or sum(1 for x in v.link_edges if x.is_boundary) != 2)]
        return edges, verts

    for _ in range(4):  # spots that are no longer manifold: cut the faces around them out and fill again
        edges, verts = broken()
        spots = {v for e in edges for v in e.verts} | set(verts)
        if not spots:
            break
        faces = {f for v in spots for f in v.link_faces}
        bmesh.ops.delete(bm, geom=list(faces), context="FACES_ONLY")
        loose = [e for e in bm.edges if not e.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context="EDGES")
        lv = [v for v in bm.verts if not v.link_edges]
        if lv:
            bmesh.ops.delete(bm, geom=lv, context="VERTS")
        fill_new_holes()
    edges, verts = broken()
    bad = len(edges) + len(verts)
    bm.verts.layers.int.remove(own)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.update()
    return left, bad


def _third(f, a, b):
    return next(v for v in f.verts if v is not a and v is not b)


def _process(sub, wl, L, iterations, smooth, stats, *, fixed=None):
    """isotropic remeshing of the small region mesh; its open border stays exactly as it is"""
    lo, hi = 0.8 * L, 4.0 / 3.0 * L
    if fixed is None:
        ref = sub.copy()
        bvh = BVHTree.FromBMesh(ref)

    def inside(v):
        return not v.is_boundary and (fixed is None or v[wl] > 0)

    for _ in range(int(iterations)):
        # 1) split long edges: new point in the middle, connected to the opposite corners (stays manifold)
        for e in sorted((e for e in sub.edges if not e.is_boundary and e.calc_length() > hi),
                        key=lambda e: -e.calc_length()):
            if not e.is_valid or e.calc_length() <= hi or any(len(f.verts) != 3 for f in e.link_faces):
                continue
            a, b = e.verts
            if fixed is not None and not fixed.can_split(sub, e):
                continue
            opp = [_third(f, a, b) for f in e.link_faces]
            w = min(a[wl], b[wl])
            _, nv = bmesh.utils.edge_split(e, a, 0.5)
            nv[wl] = w
            if fixed is not None:
                fixed.midpoint(a, b, nv)
            for o in opp:
                f = next((f for f in nv.link_faces if o in f.verts and len(f.verts) == 4), None)
                if f is not None:
                    bmesh.utils.face_split(f, nv, o)
            stats["splits"] += 1
        # 2) collapse short edges (link condition keeps the mesh manifold, no edge may get too long)
        # independent edges (no shared neighbours) are collected and collapsed in ONE call: an operator call per
        # edge costs as much as the whole batch
        for _round in range(3):
            done, batch = set(), []
            for e in sorted((e for e in sub.edges if e.calc_length() < lo), key=lambda e: e.calc_length()):
                a, b = e.verts
                if a in done or b in done or not (inside(a) and inside(b)):
                    continue
                if any(len(f.verts) != 3 for f in e.link_faces):
                    continue
                na = {x.other_vert(a) for x in a.link_edges}
                nb = {x.other_vert(b) for x in b.link_edges}
                if len(na & nb) != 2:
                    continue
                mid = (a.co + b.co) / 2
                if any((q.co - mid).length > hi for q in (na | nb) - {a, b}):
                    continue
                if fixed is not None and not fixed.prepare_collapse(e, mid):
                    continue
                done |= na | nb
                batch.append(e)
            if not batch:
                break
            bmesh.ops.collapse(sub, edges=batch, uvs=False)
            stats["collapses"] += len(batch)
        # 3) flip edges toward valence 6 (4 on the border), but not across creases
        sub.normal_update()
        for e in list(sub.edges):
            if not e.is_valid or len(e.link_faces) != 2:
                continue
            a, b = e.verts
            if not (inside(a) and inside(b)):
                continue
            fa, fb = e.link_faces
            if len(fa.verts) != 3 or len(fb.verts) != 3:
                continue
            c, d = _third(fa, a, b), _third(fb, a, b)
            if c is d or sub.edges.get((c, d)) is not None:
                continue
            if fixed is not None and not fixed.can_flip(e, c, d):
                continue
            tv = lambda v: 4 if v.is_boundary else 6  # noqa: E731
            dev = lambda v, k: abs(len(v.link_edges) + k - tv(v))  # noqa: E731
            if dev(a, -1) + dev(b, -1) + dev(c, 1) + dev(d, 1) >= dev(a, 0) + dev(b, 0) + dev(c, 0) + dev(d, 0):
                continue
            if fa.normal.angle(fb.normal, 0.0) > math.radians(30):
                continue
            if bmesh.utils.edge_rotate(e, False) is not None:
                stats["flips"] += 1
        sub.normal_update()
        # Protected Sculpt works entirely in the local edge graph. A nearest
        # surface query here could jump to the other side of a thin shell.
        if fixed is not None:
            continue
        # 4) tangential relaxation, back onto the original surface; faded by the region weight
        moves = {}
        for v in sub.verts:
            if not inside(v):
                continue
            nb = [x.other_vert(v).co for x in v.link_edges]
            c = sum(nb, Vector()) / len(nb)
            dvec = c - v.co
            dvec -= v.normal * dvec.dot(v.normal)
            p = v.co + dvec * min(1.0, v[wl])
            hit = bvh.find_nearest(p)
            moves[v] = hit[0] if hit[0] is not None else p
        for v, p in moves.items():
            v.co = p
        sub.normal_update()
    if fixed is not None:
        return
    # light smoothing of the shape (Taubin: no shrinking), faded by the region weight
    for _ in range(int(smooth)):
        for lam in (0.5, -0.53):
            new_co = {}
            for v in sub.verts:
                if inside(v):
                    nb = [x.other_vert(v).co for x in v.link_edges]
                    new_co[v] = v.co + (sum(nb, Vector()) / len(nb) - v.co) * (lam * v[wl])
            for v, p in new_co.items():
                v.co = p
    ref.free()


def remesh_local(project, object, part=None, center=None, radius=None, vertex_group=None, edge_length=None,
                 iterations=5, smooth=3):
    t0 = time.time()
    ensure_object_mode()
    obj = get_object(object, mesh=True)
    weight, what = _region(obj, part, center, radius, vertex_group)
    me = obj.data
    before = analyze_object(obj)
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    plab = bm.faces.layers.int.get("chisel_part")
    reg = [f for f in bm.faces if all(weight[v.index] > 0 for v in f.verts)]
    if len(reg) < 20:
        bm.free()
        raise ToolError(f"The region ({what}) holds almost no faces of {obj.name}")

    # cut the region out as a small mesh (bmesh operators on the whole mesh are slow)
    sub = bmesh.new()
    wl = sub.verts.layers.float.new("w")
    sl = sub.faces.layers.int.new("part")
    vmap = {}
    for f in reg:
        for v in f.verts:
            if v not in vmap:
                nv = sub.verts.new(v.co)
                nv[wl] = float(weight[v.index])
                vmap[v] = nv
        sf = sub.faces.new([vmap[v] for v in f.verts])
        sf[sl] = f[plab] if plab else 0
    sub.normal_update()
    if edge_length:
        L = float(edge_length) / float(np.abs(np.array(obj.matrix_world)[:3, :3]).max())
    else:  # the triangle size around the region: the band should look like its surroundings
        rim = [e.calc_length() for e in sub.edges if e.is_boundary]
        L = float(np.median(rim)) if rim else float(np.median([e.calc_length() for e in sub.edges]))
    border_old = {nv: v for v, nv in vmap.items() if nv.is_boundary}
    stats = {"splits": 0, "collapses": 0, "flips": 0}
    _process(sub, wl, L, iterations, smooth, stats)

    # put it back: border points are the original ones, everything inside is new
    snap = me.copy()
    inner_old = [v for v, nv in vmap.items() if nv not in border_old]
    bmesh.ops.delete(bm, geom=reg, context="FACES_ONLY")
    bmesh.ops.delete(bm, geom=[v for v in inner_old if v.is_valid], context="VERTS")
    loose_e = {e for v in border_old.values() for e in v.link_edges if not e.link_faces}
    if loose_e:
        bmesh.ops.delete(bm, geom=list(loose_e), context="EDGES")
    put = dict(border_old)
    for v in sub.verts:
        if v not in put:
            put[v] = bm.verts.new(v.co)
    failed = 0
    for sf in sub.faces:
        try:
            f = bm.faces.new([put[v] for v in sf.verts])
            if plab:
                f[plab] = sf[sl]
            f.smooth = True
        except ValueError:
            failed += 1
    sub.free()
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    me.update()
    after = analyze_object(obj)
    if (failed or after["non_manifold_edges"] > before["non_manifold_edges"] or after["parts"] > before["parts"]
            or after["boundary_edges"] > before["boundary_edges"]):
        obj.data = snap
        bpy.data.meshes.remove(me)
        raise ToolError("remesh_local would break the mesh (failed faces {}, non-manifold {} -> {}, open edges "
                        "{} -> {}, parts {} -> {}); nothing was changed".format(
                            failed, before["non_manifold_edges"], after["non_manifold_edges"],
                            before["boundary_edges"], after["boundary_edges"], before["parts"], after["parts"]))
    bpy.data.meshes.remove(snap)
    return {"object": obj.name, "region": what, "target_edge_m": round(L, 4), **stats,
            "tris_before": before["tris"], "tris_after": after["tris"],
            "boundary_edges": after["boundary_edges"], "non_manifold_edges": after["non_manifold_edges"],
            "seconds": round(time.time() - t0, 1)}
