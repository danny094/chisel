# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""part_retopo: quad retopology whose edge loops follow the part borders, denser where parts ask for it.

Steps (worked out on copies, see the project notes):
  1. copy of the mesh; every part border (paint layers) is smoothed into a calm line and marked sharp
  2. clean_slivers (QuadriFlow refuses edges under ~0.1 mm)
  3. density mask: a part with factor f is grown by sqrt(f) about its border centre (soft ramp inward), so
     QuadriFlow, which spreads quads by area, gives it about f times the quads
  4. QuadriFlow in a SEPARATE headless Blender: a hang is killed after `timeout`, the person's Blender never blocks
  5. every new point goes back onto the original surface (same spot in the same original triangle)
  6. parts onto the quads from the regions the border loops enclose (no stairs), majority label per region
The result is a NEW object; the original stays untouched (it is the source for a normal map later)."""
import math
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform
from mathutils.kdtree import KDTree

from .blender_ops import ToolError, ensure_object_mode, get_object

MAX_FACTOR = 3.0  # stronger factors plus sharp borders made QuadriFlow hang (> 15 min)
MIN_FREE_RAM = 1.5e9  # bytes: stop the QuadriFlow process before the PC starts swapping
MAX_BLOBS = 40  # dense areas per run (strongest and largest first)


def _free_ram():
    if os.name != "nt":
        return None
    import ctypes

    class MS(ctypes.Structure):
        _fields_ = [("len", ctypes.c_ulong), ("load", ctypes.c_ulong), ("total", ctypes.c_ulonglong),
                    ("avail", ctypes.c_ulonglong), ("tp", ctypes.c_ulonglong), ("ap", ctypes.c_ulonglong),
                    ("tv", ctypes.c_ulonglong), ("av", ctypes.c_ulonglong), ("ext", ctypes.c_ulonglong)]
    m = MS()
    m.len = ctypes.sizeof(MS)
    return m.avail if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)) else None


def _edge_faces(me):
    """for every edge its first and second face (-1 if none)"""
    lt = np.empty(len(me.polygons), dtype=np.int32)
    me.polygons.foreach_get("loop_total", lt)
    le = np.empty(len(me.loops), dtype=np.int32)
    me.loops.foreach_get("edge_index", le)
    face_of_loop = np.repeat(np.arange(len(me.polygons)), lt)
    first = np.full(len(me.edges), -1)
    second = np.full(len(me.edges), -1)
    order = np.argsort(le, kind="stable")
    es, fs = le[order], face_of_loop[order]
    starts = np.r_[0, np.flatnonzero(np.diff(es)) + 1]
    for s in starts:
        first[es[s]] = fs[s]
        if s + 1 < len(es) and es[s + 1] == es[s]:
            second[es[s]] = fs[s + 1]
    return first, second


def _closed(me):
    """True when every edge has exactly two faces"""
    first, second = _edge_faces(me)
    return bool(((first >= 0) & (second >= 0)).all())


def _arrays(me):
    P = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", P)
    return P.reshape(-1, 3)


def _calm_labels(me, labels, k, passes):
    """Part borders calmed down to the scale of the new quads: every face's part is diffused over its
    neighbours `passes` times (reach ~ sqrt(passes) faces), then the strongest part wins. Wiggles smaller than a
    quad go away, so QuadriFlow can lay ONE loop along each border. Parts that would vanish keep their faces."""
    from .part_regions import _face_adjacency

    indptr, nb = _face_adjacency(me)
    deg = np.diff(indptr).astype(np.float64)
    S = np.zeros((len(labels), k), dtype=np.float32)
    S[np.arange(len(labels)), labels] = 1.0
    valid = deg > 0
    starts = indptr[:-1][valid]
    for _ in range(int(passes)):
        acc = np.zeros_like(S)
        acc[valid] = np.add.reduceat(S[nb], starts, axis=0)
        S = (S + acc) / (1.0 + deg)[:, None]
    out = S.argmax(1).astype(labels.dtype)
    for lab in np.unique(labels):
        if not (out == lab).any():
            out[labels == lab] = lab
    return out


def _face_pairs(me):
    """pairs of faces that share an edge (each pair once)"""
    first, second = _edge_faces(me)
    ok = (first >= 0) & (second >= 0)
    return first[ok], second[ok]


def _components(mask, a, b):
    """connected pieces of the faces in `mask` (face pairs a-b = neighbours); -1 outside"""
    n = len(mask)
    comp = np.where(mask, np.arange(n), -1)
    keep = mask[a] & mask[b]
    a, b = a[keep], b[keep]
    if not len(a):
        return comp
    idx = np.flatnonzero(mask)
    for _ in range(10000):
        m = np.minimum(comp[a], comp[b])
        old = comp.copy()
        np.minimum.at(comp, a, m)
        np.minimum.at(comp, b, m)
        comp[idx] = comp[comp[idx]]  # pointer jumping: converges in few rounds
        if np.array_equal(comp, old):
            break
    return comp


def _detail(me, P, quad):
    """how much shape the surface has at the scale of the new quads, per face (0 = flat/smooth there):
    distance of each point from a copy smoothed over about one quad, in quads. Noses, lips, ears, fingers
    and knuckles stand out; backs and thighs do not. Works for any shape, no image model involved."""
    ev = np.empty(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get("vertices", ev)
    ev = ev.reshape(-1, 2)
    n = len(P)
    deg = np.bincount(ev.ravel(), minlength=n).astype(np.float64)
    edge = float(np.median(np.linalg.norm(P[ev[:, 0]] - P[ev[:, 1]], axis=1)))
    iters = int(np.clip(0.5 * (quad / max(edge, 1e-9)) ** 2, 4, 120))
    S = P.copy()
    for _ in range(iters):
        acc = np.empty_like(S)
        for c in range(3):
            acc[:, c] = (np.bincount(ev[:, 0], weights=S[ev[:, 1], c], minlength=n)
                         + np.bincount(ev[:, 1], weights=S[ev[:, 0], c], minlength=n))
        S = (S + acc) / (1.0 + deg)[:, None]
    dv = np.linalg.norm(P - S, axis=1) / quad
    lt = np.empty(len(me.polygons), dtype=np.int64)
    me.polygons.foreach_get("loop_total", lt)
    lv = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", lv)
    lf = np.repeat(np.arange(len(lt)), lt)
    return np.bincount(lf, weights=dv[lv], minlength=len(lt)) / lt, iters


def _sharp_parts(labels, names, area, a, b, quad):
    """parts whose borders make good edge loops: big enough and in one or two clean pieces. Small or
    patchy parts (an image model's eye box, a fringe of the mouth) only get their quads, no forced loops."""
    same = labels[a] == labels[b]
    comp = _components(labels >= 0, a[same], b[same])
    total = float(area.sum())
    ok, why = set(), {}
    for i, nm in enumerate(names):
        sel = labels == i
        ai = float(area[sel].sum())
        if ai < max(0.004 * total, 25 * quad * quad):
            why[nm] = "small"
            continue
        _, inv = np.unique(comp[sel], return_inverse=True)
        pieces = np.sort(np.bincount(inv, weights=area[sel]))[::-1]
        if pieces[:2].sum() < 0.9 * ai:
            why[nm] = "patchy"
            continue
        ok.add(i)
    return ok, why


def prepare(obj, density=None, ramp=0.04, sharp_borders=True, smooth=20, target_faces=5000, adaptive=0.0):
    """Steps 1-3 on a copy. Returns the state for run_quadriflow / finish (the copy is written to a temp file).
    adaptive 0..1: more quads where the surface has more shape (measured, up to x3); density: per part."""
    from . import cutting, marking, remesh

    t0 = time.time()
    src = obj.data
    labels, names, colors = marking.load(obj)
    has_parts = len(names) > 1 and len(labels) == len(src.polygons)
    notes = []
    area = np.empty(len(src.polygons))
    src.polygons.foreach_get("area", area)
    quad = math.sqrt(area.sum() / max(200, int(target_faces)))
    scale = float(np.mean([abs(s) for s in obj.matrix_world.to_scale()])) or 1.0
    ramp_local = float(ramp) / scale  # ramp is given in meters
    fa, fb = _face_pairs(src)
    calm = labels
    sharp_ok, why = set(), {}
    if has_parts:
        # unmarked faces are their own class (index k) here, never silently the first part
        k = len(names)
        work_lab = np.where(labels >= 0, labels, k)
        tri = math.sqrt(2.0 * float(np.median(area)))  # edge of a typical original triangle
        passes = int(np.clip((0.6 * quad / max(tri, 1e-9)) ** 2, 2, 80))
        calm_k = _calm_labels(src, work_lab, k + 1, passes)
        calm = np.where(calm_k == k, -1, calm_k)
        sharp_ok, why = _sharp_parts(labels, names, area, fa, fb, quad)
        if why:
            notes.append("no edge loops forced along: " + ", ".join(f"{n} ({w})" for n, w in why.items()))
    # the original surface, for putting points back and reading parts
    P_orig = _arrays(src)
    polys_orig = [tuple(p.vertices) for p in src.polygons]
    bvh_orig = BVHTree.FromPolygons([Vector(p) for p in P_orig], polys_orig)

    # density per part: explicit factors, and (adaptive) a factor for every large clean part from its measured
    # shape (hands with fingers, a head with ears and nose get more; thighs and back stay even). Tested: many
    # small measured spots, each warped on its own, made QuadriFlow collapse arms and hands, whole clean parts
    # (hands x3) work. Finer density inside one part needs an own remesher (AU-001).
    factors = {}
    detail_info = None
    if adaptive and adaptive > 0 and has_parts and sharp_ok:
        d, iters = _detail(src, P_orig, quad)
        med = max(float(np.median(d)), 1e-9)
        auto = {}
        for i in sorted(sharp_ok):
            sel = labels == i
            r = float((d[sel] * area[sel]).sum() / area[sel].sum()) / med
            f = 1.0 + (r - 1.0) * 1.5 * float(adaptive)
            f = float(np.clip(np.round(f * 2) / 2, 1.0, 1.0 + 2.0 * min(1.0, float(adaptive))))
            if f > 1:
                auto[names[i]] = f
        factors.update(auto)
        detail_info = {"median_shape": round(med, 3), "auto": auto, "smoothing_passes": iters}
    elif adaptive and adaptive > 0:
        notes.append("adaptive needs large parts (segment_view/segment_apply or the brush): density stays even")
    if density:
        for name, f in density.items():
            if not has_parts or name not in names:
                raise ToolError(f"No part '{name}' (parts: {', '.join(names) or 'none'})")
            f = float(f)
            if f <= 0:
                raise ToolError("density factors must be > 0")
            if f > MAX_FACTOR:
                notes.append(f"{name}: factor {f:g} limited to {MAX_FACTOR:g} (stronger ones hang QuadriFlow; "
                             "raise target_faces for more detail)")
                f = MAX_FACTOR
            factors[name] = f  # an explicit factor wins over the measured one
    blob = np.full(len(src.polygons), -1)
    blob_f = []
    for name, f in factors.items():
        if abs(f - 1) < 1e-6:
            continue
        sel = labels == names.index(name)
        comp = _components(sel, fa, fb)
        ids, inv = np.unique(comp[sel], return_inverse=True)
        sizes = np.bincount(inv, weights=area[sel])
        sel_faces = np.flatnonzero(sel)
        for j in np.flatnonzero(sizes >= 0.25 * sizes.max()):  # the part itself, not stray bits of it elsewhere
            faces_j = sel_faces[inv == j]          # (an image model's hand box that also caught the shoulder)
            if sizes[j] >= 6 * quad * quad and len(blob_f) < MAX_BLOBS:
                blob[faces_j] = len(blob_f)
                blob_f.append(f)

    me = src.copy()
    me.name = "_chisel_retopo_work"
    tmp = bpy.data.objects.new("_chisel_retopo_work", me)
    try:
        border_pts = np.zeros((0, 3))
        if has_parts and sharp_ok:
            for i in sorted(sharp_ok):
                cutting.smooth_borders(tmp, labels == i, iterations=int(smooth))
            first, second = _edge_faces(me)
            la, lb = labels[np.maximum(first, 0)], labels[np.maximum(second, 0)]
            border = (first >= 0) & (second >= 0) & (la != lb) & np.isin(la, list(sharp_ok)) & np.isin(lb, list(sharp_ok))
            sh = me.attributes.get("sharp_edge") or me.attributes.new("sharp_edge", "BOOLEAN", "EDGE")
            sh.data.foreach_set("value", (border & bool(sharp_borders)).astype(bool))
            # points along every loop border, to find the new edges that lie on a border afterwards
            ev = np.empty(len(me.edges) * 2, dtype=np.int64)
            me.edges.foreach_get("vertices", ev)
            ev = ev.reshape(-1, 2)[border]
            P = _arrays(me)
            ts = np.linspace(0, 1, 5)[:, None, None]
            border_pts = (P[ev[:, 0]][None] * (1 - ts) + P[ev[:, 1]][None] * ts).reshape(-1, 3)
        left, bad = remesh.clean_slivers(tmp)
        if bad:
            raise ToolError(f"The mesh has {bad} non-manifold spots that could not be repaired; QuadriFlow needs a "
                            "clean surface (try remesh_local there first)")
        me = tmp.data
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        me.update()

        P0 = _arrays(me)
        tris = np.array([tuple(p.vertices)[:3] for p in me.polygons], dtype=np.int64)  # all triangles now
        P1 = P0.copy()
        used = {}
        if blob_f:
            fc = np.empty(len(me.polygons) * 3)
            me.polygons.foreach_get("center", fc)
            fidx = np.array([bvh_orig.find_nearest(Vector(c))[2] for c in fc.reshape(-1, 3)], dtype=np.int64)
            wblob = blob[fidx]
            lv = np.empty(len(me.loops), dtype=np.int64)
            me.loops.foreach_get("vertex_index", lv)
            lt = np.empty(len(me.polygons), dtype=np.int64)
            me.polygons.foreach_get("loop_total", lt)
            lface = np.repeat(np.arange(len(me.polygons)), lt)
            for bi, f in enumerate(blob_f):
                inside = np.zeros(len(P0), dtype=bool)
                inside[lv[wblob[lface] == bi]] = True
                outside = np.zeros(len(P0), dtype=bool)
                outside[lv[wblob[lface] != bi]] = True
                rim = inside & outside
                idx = np.flatnonzero(inside & ~rim)
                if not rim.any() or not len(idx):
                    continue
                c = P0[rim].mean(0)
                kd = KDTree(int(rim.sum()))
                for k2, p in enumerate(P0[rim]):
                    kd.insert(p, k2)
                kd.balance()
                dist = np.array([kd.find(P0[j])[2] for j in idx])
                # the ramp never longer than a third of the blob's depth: small parts still reach their factor
                r = max(min(ramp_local, float(dist.max()) / 3.0), 1e-6)
                tt = np.clip(dist / r, 0, 1)
                w = tt * tt * (3 - 2 * tt)
                P1[idx] = c + (P0[idx] - c) * (1 + w[:, None] * (math.sqrt(f) - 1))
                used[f"x{f:g}"] = used.get(f"x{f:g}", 0) + 1
            ev = np.empty(len(me.edges) * 2, dtype=np.int64)
            me.edges.foreach_get("vertices", ev)
            ev = ev.reshape(-1, 2)
            for _ in range(5):  # the warp must not leave edges under 0.15 mm: pull such ends apart a little
                L1 = np.linalg.norm(P1[ev[:, 0]] - P1[ev[:, 1]], axis=1)
                short = np.flatnonzero(L1 < 1.6e-4)
                if not len(short):
                    break
                for e in short:
                    a, b = ev[e]
                    dd = P1[b] - P1[a]
                    ln = np.linalg.norm(dd)
                    dd = dd / ln if ln > 1e-12 else np.array([1.0, 0, 0])
                    P1[b] = P1[a] + dd * 2e-4
            me.vertices.foreach_set("co", P1.ravel())
            me.update()
        work = Path(tempfile.mkdtemp(prefix="chisel_retopo_"))
        path = work / "in.blend"
        bpy.data.libraries.write(str(path), {tmp}, compress=False)
    finally:
        bpy.data.objects.remove(tmp)
        if me.users == 0:
            bpy.data.meshes.remove(me)
    # points spread over the original surface: is the new mesh everywhere, also on every part?
    rng = np.random.default_rng(0)
    pick = rng.choice(len(polys_orig), size=min(20000, len(polys_orig)), replace=False)
    return {"object": obj.name, "work": work, "in": path, "labels": calm, "names": names, "colors": colors,
            "has_parts": has_parts, "bvh_orig": bvh_orig, "P0": P0, "P1": P1, "tris": tris, "warped": bool(used),
            "density_used": {"factors": factors, "warped_areas": used, **({"measured": detail_info} if detail_info else {})},
            "border_pts": border_pts, "slivers_left": left, "notes": notes,
            "loop_parts": [names[i] for i in sorted(sharp_ok)],
            "samples": np.array([P_orig[list(polys_orig[i])].mean(0) for i in pick]),
            "sample_part": calm[pick] if has_parts else np.full(len(pick), -1),
            "closed": _closed(src), "quad": quad,
            "prep_seconds": round(time.time() - t0, 1), "faces_in": len(src.polygons)}


def _uncovered(state, V, loop_total, loop_verts):
    """share of the original surface farther than half a quad from the new mesh"""
    faces, k = [], 0
    for t in loop_total:
        faces.append(tuple(int(v) for v in loop_verts[k:k + t]))
        k += t
    bvh = BVHTree.FromPolygons([Vector(p) for p in V], faces)
    lim = 0.5 * state["quad"]
    far = 0
    for p in state["samples"]:
        hit = bvh.find_nearest(Vector(p))
        if hit[0] is None or hit[3] > lim:
            far += 1
    return far / max(1, len(state["samples"]))


MAX_UNCOVERED = 0.025  # a collapsed limb misses ~7 %; generator spikes alone leave ~1 %
MAX_FOLDED = 0.004  # share of the new surface turned against the original (folds, flipped spots)
MAX_PART_UNCOVERED = 0.10  # one part (a hand, the face) may not be missing more than this


def _evaluate(state, V, loop_total, loop_verts):
    """clean up (QuadriFlow leftovers) and judge the RESULT that would be kept: coverage of the original overall
    and per part, and folded spots (faces turned against the original surface)"""
    bm = bmesh.new()
    vs = [bm.verts.new(tuple(p)) for p in V]
    k = 0
    for t in loop_total:
        try:
            bm.faces.new([vs[int(i)] for i in loop_verts[k:k + t]])
        except ValueError:  # duplicate face
            pass
        k += t
    holes = _tidy(bm, state["quad"], state.get("closed"))
    bm.verts.index_update()
    bm.faces.index_update()
    V2 = np.array([v.co[:] for v in bm.verts])
    faces = [[v.index for v in f.verts] for f in bm.faces]
    lt2 = np.array([len(f) for f in faces], dtype=np.int32)
    lv2 = np.array([i for f in faces for i in f], dtype=np.int32)
    bvh_new = BVHTree.FromPolygons([Vector(p) for p in V2], faces)
    lim = 0.5 * state["quad"]
    far = np.array([(h[0] is None or h[3] > lim) for h in (bvh_new.find_nearest(Vector(p)) for p in state["samples"])])
    weak = {}
    if state["has_parts"]:
        sp = state["sample_part"]
        for i, nm in enumerate(state["names"]):
            sel = sp == i
            if sel.sum() >= 30 and far[sel].mean() > MAX_PART_UNCOVERED:
                weak[nm] = round(float(far[sel].mean()), 3)
    bvh = state["bvh_orig"]
    folded = total = 0.0
    for f in bm.faces:
        a = f.calc_area()
        total += a
        hit = bvh.find_nearest(f.calc_center_median())
        if hit[0] is not None and f.normal.dot(hit[1]) < -0.3:
            folded += a
    bm.free()
    unc = float(far.mean()) if len(far) else 0.0
    fold = folded / max(total, 1e-12)
    ok = unc <= MAX_UNCOVERED and fold <= MAX_FOLDED and not weak
    return {"ok": ok, "score": unc + 3 * fold + sum(weak.values()), "uncovered": round(unc, 4),
            "folded": round(fold, 4), "weak_parts": weak, "holes": holes, "faces": len(faces),
            "V": V2, "loop_total": lt2, "loop_verts": lv2}


def run_quadriflow(state, target_faces, sharp_borders=True, timeout=180, seed=0, cancel=None, progress=None):
    """Step 4 (+5): QuadriFlow, checked against the original. QuadriFlow is fickle (it can collapse a limb with
    one seed and not with another), so a bad result is retried with another seed and then without sharp
    borders; the best one is kept. Returns the points already back on the original surface."""
    sharp = bool(sharp_borders and state["has_parts"] and state.get("loop_parts"))
    attempts = [(seed, sharp), (seed + 1, sharp)] + ([(seed, False)] if sharp else [(seed + 2, False)])
    t_all = time.time()
    best, tried, last_error = None, [], None
    for n, (sd, sh) in enumerate(attempts):
        if n and time.time() - t_all > 2 * timeout:
            break
        try:
            co, lt, lv = _run_once(state, target_faces, sh, timeout, sd, cancel, progress, n)
        except ToolError as error:
            if "did not finish" not in str(error):  # cancel, RAM, crash: stop
                raise
            last_error = error
            tried.append({"seed": sd, "sharp": sh, "result": "timeout"})
            continue
        if progress:
            progress(0.86, "Cleaning up and checking against the original shape")
        V = _unwarp(state, np.asarray(co, dtype=np.float64))
        ev = _evaluate(state, V, lt, lv)
        tried.append({"seed": sd, "sharp": sh, "faces": ev["faces"], "uncovered": ev["uncovered"],
                      "folded": ev["folded"], **({"weak_parts": ev["weak_parts"]} if ev["weak_parts"] else {})})
        if best is None or (ev["ok"], -ev["score"]) > (best[0]["ok"], -best[0]["score"]):
            best = (ev, sh)
        if ev["ok"]:
            break
    state["attempts"] = tried
    if best is None:
        raise last_error or ToolError("QuadriFlow gave no result")
    ev, sh = best
    state["sharp_used"] = sh
    state["holes"] = ev["holes"]
    V, lt, lv = ev["V"], ev["loop_total"], ev["loop_verts"]
    if not ev["ok"]:
        state["notes"].append(
            f"Best of {len(tried)} tries is not clean: {ev['uncovered']:.1%} of the surface not covered, "
            f"{ev['folded']:.1%} folded" + (f", weak parts {ev['weak_parts']}" if ev["weak_parts"] else "")
            + ". Check the renders; try other target_faces, adaptive 0 or sharp_borders false")
    if sharp and not sh:
        state["notes"].append("QuadriFlow failed with sharp part borders; this result ignores them (loops do not "
                              "follow the borders exactly)")
    return V, lt, lv


def _run_once(state, target_faces, sharp, timeout, seed, cancel, progress, n):
    """one QuadriFlow run in its own headless Blender. Killed on timeout, cancel or low RAM."""
    out = state["work"] / f"out{n}.npz"
    runner = Path(__file__).with_name("retopo_runner.py")
    cmd = [bpy.app.binary_path, "-b", "--factory-startup", "--python", str(runner), "--",
           str(state["in"]), str(out), str(int(target_faces)), "1" if sharp else "0", str(int(seed))]
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    t0 = time.time()
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=flags)
    reason = None
    try:
        while proc.poll() is None:
            time.sleep(0.5)
            el = time.time() - t0
            if progress:
                progress(min(0.85, 0.2 + 0.65 * el / timeout),
                         f"QuadriFlow running ({int(el)} s)" + (f", attempt {n + 1}" if n else ""))
            if el > timeout:
                reason = (f"QuadriFlow did not finish in {timeout} s and was stopped (nothing changed). Lower the "
                          "density factors or target_faces, or try sharp_borders=false")
            elif cancel is not None and cancel():
                reason = "cancelled"
            else:
                free = _free_ram()
                if free is not None and free < MIN_FREE_RAM:
                    reason = "QuadriFlow was stopped: the PC is running out of RAM (nothing changed)"
            if reason:
                proc.kill()
                proc.wait(10)
                break
    finally:
        if proc.poll() is None:
            proc.kill()
    log = (proc.stdout.read() or b"").decode("utf-8", "replace") if proc.stdout else ""
    if reason:
        raise ToolError(reason)
    if proc.returncode != 0 or not out.is_file():
        tail = " | ".join(line for line in log.splitlines()[-6:] if line.strip())
        raise ToolError(f"QuadriFlow failed (exit {proc.returncode}): {tail[:400]}")
    with np.load(out) as d:
        co, lt, lv = d["co"].copy(), d["loop_total"].copy(), d["loop_verts"].copy()
    state["qf_seconds"] = round(state.get("qf_seconds", 0) + time.time() - t0, 1)
    return co, lt, lv


def _unwarp(state, Q):
    """Step 5: each new point back onto the original surface"""
    out = np.empty_like(Q)
    if state["warped"]:
        P0, P1, tris = state["P0"], state["P1"], state["tris"]
        warped = BVHTree.FromPolygons([Vector(p) for p in P1], [tuple(t) for t in tris])
        for k, q in enumerate(Q):
            loc, _, fi, _ = warped.find_nearest(Vector(q))
            a, b, c = tris[fi]
            p = barycentric_transform(loc, Vector(P1[a]), Vector(P1[b]), Vector(P1[c]),
                                      Vector(P0[a]), Vector(P0[b]), Vector(P0[c]))
            out[k] = p[:]
    else:
        out[:] = Q
    bvh = state["bvh_orig"]
    lim = 0.25 * state["quad"]  # never pull a point onto a far-off sliver/spike triangle of the original
    for k, q in enumerate(out):
        loc, _, _, dist = bvh.find_nearest(Vector(q))
        if loc is not None and dist < lim:
            out[k] = loc[:]
    return out


def _parts(state, me):
    """Step 6: labels from the regions the border loops enclose; majority of the nearest original part"""
    names, labels = state["names"], state["labels"]
    n = len(me.polygons)
    cen = np.empty(n * 3)
    me.polygons.foreach_get("center", cen)
    bvh = state["bvh_orig"]
    near = np.array([labels[bvh.find_nearest(Vector(c))[2]] for c in cen.reshape(-1, 3)], dtype=np.int32)
    bp = state["border_pts"]
    on_border = np.zeros(len(me.edges), dtype=bool)
    if len(bp):  # new edges lying on a loop border block the vote below
        kd = KDTree(len(bp))
        for k, p in enumerate(bp):
            kd.insert(p, k)
        kd.balance()
        P = _arrays(me)
        ev = np.empty(len(me.edges) * 2, dtype=np.int64)
        me.edges.foreach_get("vertices", ev)
        ev = ev.reshape(-1, 2)
        L = np.linalg.norm(P[ev[:, 0]] - P[ev[:, 1]], axis=1)
        eps = 0.3 * float(np.median(L))
        dv = np.array([kd.find(p)[2] for p in P])
        mid = (P[ev[:, 0]] + P[ev[:, 1]]) / 2
        dm = np.array([kd.find(p)[2] for p in mid])
        on_border = (dv[ev[:, 0]] < eps) & (dv[ev[:, 1]] < eps) & (dm < eps)
    first, second = _edge_faces(me)
    inner = (first >= 0) & (second >= 0)
    open_e = inner & ~on_border
    # neighbours vote across edges that are NOT on a border loop: a part ends exactly at its loop (no stairs),
    # where no loop runs the majority of the neighbours decides (a stray quad joins its surroundings)
    fa, fb = first[open_e], second[open_e]
    k = len(names) + 1  # the last class = unmarked
    near = np.where(near >= 0, near, k - 1)
    out = near.copy()
    for _ in range(12):
        votes = np.zeros((n, k))
        votes[np.arange(n), out] += 1.0  # its own part
        np.add.at(votes, (fa, out[fb]), 1.0)
        np.add.at(votes, (fb, out[fa]), 1.0)
        new = votes.argmax(1)
        if (new == out).all():
            break
        out = new
    for lab in np.unique(near):  # a small part the vote swallowed comes back where the original had it
        if not (out == lab).any():
            out[near == lab] = lab
    out = np.where(out == k - 1, -1, out)
    return out, int(on_border[inner].sum())


def _close_small_holes(bm, max_sides=12):
    holes = 0
    open_edges = [e for e in bm.edges if e.is_boundary]
    if open_edges:
        holes += len(bmesh.ops.holes_fill(bm, edges=open_edges, sides=max_sides)["faces"])
    rest = {e for e in bm.edges if e.is_boundary}
    while rest:  # holes_fill skips some (pinched loops): close each remaining small loop on its own
        group, todo = set(), [rest.pop()]
        while todo:
            e = todo.pop()
            group.add(e)
            for v in e.verts:
                for x in v.link_edges:
                    if x in rest:
                        rest.discard(x)
                        todo.append(x)
        if len(group) <= max_sides:
            try:
                holes += len(bmesh.ops.contextual_create(bm, geom=list(group))["faces"])
            except Exception:
                pass
    return holes


def _tidy(bm, quad, closed):
    """QuadriFlow leftovers: points on top of each other, slivers, tiny holes, an edge with 3 faces"""
    holes = 0
    for _ in range(3):
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.02 * quad)
        bmesh.ops.dissolve_degenerate(bm, dist=0.02 * quad, edges=bm.edges)
        extra = set()
        for e in bm.edges:  # more than two faces on an edge: the smallest ones go (the hole is closed below)
            if len(e.link_faces) > 2:
                extra.update(sorted(e.link_faces, key=lambda f: f.calc_area())[:len(e.link_faces) - 2])
        if extra:
            bmesh.ops.delete(bm, geom=list(extra), context="FACES")
        loose = [v for v in bm.verts if not v.link_faces]
        if loose:
            bmesh.ops.delete(bm, geom=loose, context="VERTS")
        if closed:
            holes += _close_small_holes(bm)
        bad = any(len(e.link_faces) > 2 for e in bm.edges) or (closed and any(e.is_boundary for e in bm.edges))
        if not bad:
            break
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return holes


def finish(state, V, loop_total, loop_verts, name=None):
    """Step 6 and the new object (V: points already back on the original surface)"""
    from . import marking

    obj = bpy.data.objects.get(state["object"])
    if obj is None:
        raise ToolError(f"Object '{state['object']}' is gone")
    faces, k = [], 0
    for t in loop_total:
        faces.append(tuple(int(v) for v in loop_verts[k:k + t]))
        k += t
    new_name = name or f"{obj.name}_retopo"
    old = bpy.data.objects.get(new_name)
    if old is not None:
        raise ToolError(f"An object '{new_name}' exists already: pass another name or delete it")
    me = bpy.data.meshes.new(new_name)
    me.from_pydata([tuple(v) for v in V], [], faces)  # already cleaned up and checked (_evaluate)
    me.validate()
    me.update()
    holes = state.get("holes", 0)
    new = bpy.data.objects.new(new_name, me)
    new.matrix_world = obj.matrix_world.copy()
    for col in obj.users_collection:
        col.objects.link(new)
    for mat in obj.data.materials:
        me.materials.append(mat)
    new["chisel_retopo_source"] = obj.name
    loop_edges = 0
    parts = {}
    if state["has_parts"]:
        lab, loop_edges = _parts(state, me)
        marking._save(new, lab, state["names"], state["colors"])
        marking._dirty.add(new.name)
        counts = np.bincount(lab[lab >= 0], minlength=len(state["names"]))
        parts = {nm: int(c) for nm, c in zip(state["names"], counts) if c}
    quads = sum(1 for p in me.polygons if p.loop_total == 4)
    result = {"object": new.name, "source": obj.name, "faces": len(me.polygons), "quads": quads,
              "quad_share": round(quads / max(1, len(me.polygons)), 3), "vertices": len(me.vertices),
              "faces_before": state["faces_in"], "parts": parts, "density": state["density_used"],
              "seconds": {"prepare": state["prep_seconds"], "quadriflow": state.get("qf_seconds")},
              "hint": "Original untouched (source for a normal map). Check renders from 3 sides with wireframe."}
    if state["has_parts"]:
        result["border_loop_edges"] = loop_edges  # new edges that lie on a part border
        result["loops_follow_borders"] = bool(state.get("sharp_used"))
        result["loop_parts"] = state.get("loop_parts", [])
    result["attempts"] = state.get("attempts", [])
    if holes:
        result["small_holes_closed"] = holes
    if state["notes"]:
        result["notes"] = state["notes"]
    return result


def cleanup(state):
    import shutil

    if state and state.get("work"):
        shutil.rmtree(state["work"], ignore_errors=True)


def part_retopo(project, object, target_faces=5000, density=None, ramp=0.04, sharp_borders=True,
                timeout=180, name=None, smooth=20, seed=0, adaptive=0.0):
    """All steps in one go (headless tests; the tool runs them as a job)."""
    ensure_object_mode()
    obj = get_object(object, mesh=True)
    state = prepare(obj, density, ramp, sharp_borders, smooth, target_faces, adaptive)
    try:
        co, lt, lv = run_quadriflow(state, target_faces, sharp_borders, timeout, seed)
        return finish(state, co, lt, lv, name)
    finally:
        cleanup(state)
