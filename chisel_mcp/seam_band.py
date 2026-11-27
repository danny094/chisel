# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Seam band for part_merge: connects the body's hole (rim A) with the part's open end (rim B).

Polar frame around the attachment axis, Hermite rings in the (r, h) half-section per angle, angle zipper
between consecutive loops, Taubin smoothing on the new ring points only. Works on the merged bmesh
(body + part). Expects:
- `A_loop`, `B_loop`: die beiden Randschleifen als bmesh-Vertizes (in Schleifenreihenfolge)
- `n_axis`: die Achse (zeigt zum Teil)
- `g`: der Spalt in Metern

Der Teil wird NICHT per bisect geschnitten (der Aufrufer löscht die Vertizes unter hcut).
Rückgabe: (band_faces, info) oder ValueError("NOT_STAR_SHAPED: ...").
"""

from __future__ import annotations

import math

import bmesh
import numpy as np
from mathutils import Vector

H00 = lambda t: 2 * t ** 3 - 3 * t ** 2 + 1  # noqa: E731
H10 = lambda t: t ** 3 - 2 * t ** 2 + t  # noqa: E731
H01 = lambda t: -2 * t ** 3 + 3 * t ** 2  # noqa: E731
H11 = lambda t: t ** 3 - t ** 2  # noqa: E731


def loops_of(bm):
    adj = {}
    for e in bm.edges:
        if e.is_boundary:
            a, b = e.verts
            adj.setdefault(a, []).append(b)
            adj.setdefault(b, []).append(a)
    seen, out = set(), []
    for s in adj:
        if s in seen or len(adj[s]) != 2:
            continue
        loop, prev, cur = [s], None, s
        seen.add(s)
        broke = False
        while True:
            nx = [x for x in adj[cur] if x is not prev]
            if not nx:
                break
            nxt = nx[0]
            if nxt is s:
                break
            if nxt in seen or len(adj.get(nxt, [])) != 2:
                broke = True
                break
            seen.add(nxt)
            loop.append(nxt)
            prev, cur = cur, nxt
        if not broke and len(loop) >= 3:
            out.append(loop)
    return out


def enclosed(P, u, v):
    x = P @ u
    y = P @ v
    return abs(0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y)))


def order(th):
    k = len(th)
    tu = np.unwrap(th)
    idx = np.arange(k)
    if tu[-1] < tu[0]:
        idx = idx[::-1]
    s = int(np.argmin(th[idx]))
    idx = np.roll(idx, -s)
    tu = np.unwrap(th[idx])
    tu = tu - tu[0] + th[idx[0]]
    p = np.maximum.accumulate(tu) + 1e-9 * np.arange(k)
    return idx, p


def check_star(th):
    """Tolerant: einzelne Ruecklauf-Zacken sind erlaubt (werden per untangle entzerrt).
    Abgelehnt wird nur, wenn sehr viele Punkte zuruecklaufen (> 30 %)."""
    d = np.diff(np.unwrap(th))
    span = abs(float(np.unwrap(th)[-1] - np.unwrap(th)[0]))
    if d.size == 0:
        return False, span
    if float(np.sum(d)) >= 0.0:
        bad = int((d <= 0).sum())
    else:
        bad = int((d >= 0).sum())
    ok = bad < 0.3 * d.size
    return ok, span


def rim_profile(loop, P, rth, direction, rimset):
    r, th, h = rth(P)
    tr, tz = np.zeros(len(loop)), np.zeros(len(loop))
    for i, vv in enumerate(loop):
        nbs = [e.other_vert(vv) for e in vv.link_edges if e.other_vert(vv) not in rimset]
        if not nbs:
            tz[i] = float(direction)
            continue
        Q = np.array([q.co[:] for q in nbs], dtype=np.float64)
        rq, thq, hq = rth(Q)
        # Neighbour off the seam: furthest along the axis, but penalised by the angular offset so a
        # neighbour on another branch (e.g. slanted wrist) is not picked.
        dang = np.abs((thq - th[i] + math.pi) % (2 * math.pi) - math.pi)
        k = int(np.argmin(direction * hq + 0.02 * dang))
        d = np.array([r[i] - rq[k], h[i] - hq[k]])
        ln = float(np.linalg.norm(d))
        tr[i], tz[i] = (d / ln) if ln > 1e-12 else (0.0, float(direction))
    return r, th, h, tr, tz


def _untangle(loop, o, p, r, h, th, O, u, v, n, c2, max_move):
    tu = np.unwrap(th[o])
    tu = tu - tu[0] + p[0]
    good = np.ones(len(o), bool)
    run_max = -1e9
    for i in range(len(o)):
        if tu[i] <= run_max + 1e-6:
            good[i] = False
        run_max = max(run_max, tu[i])
    for i in np.where(~good)[0]:
        if i > 0:
            good[i - 1] = False
    good[0] = True
    gi = np.where(good)[0]
    if gi.size == 0:
        return p, th, 0, 0.0
    gx = np.concatenate([gi, [gi[0] + len(o)]])
    gy = np.concatenate([tu[gi], [tu[gi[0]] + 2 * math.pi]])
    pn = np.interp(np.arange(len(o)), gx, gy)
    moved = 0.0
    for k in range(len(o)):
        if good[k]:
            continue
        i = o[k]
        vv = loop[i]
        newp = O + np.dot([c2[0] + r[i] * math.cos(pn[k]), c2[1] + r[i] * math.sin(pn[k])], [u, v]) + h[i] * n
        d = float(np.linalg.norm(newp - np.array(vv.co[:])))
        if d > max_move:
            pn[k] = tu[k]
            continue
        moved = max(moved, d)
        vv.co = Vector(newp)
    th2 = th.copy()
    th2[o] = np.mod(pn, 2 * math.pi)
    return pn + 1e-9 * np.arange(len(o)), th2, int((~good).sum()), moved


def _relax_rim(loop, o, p, r, h, iters, O, u, v, n, c2, max_move):
    rr, hh = r[o].copy(), h[o].copy()
    for _ in range(max(0, int(iters))):
        rr = 0.25 * np.roll(rr, 1) + 0.5 * rr + 0.25 * np.roll(rr, -1)
        hh = 0.25 * np.roll(hh, 1) + 0.5 * hh + 0.25 * np.roll(hh, -1)
    moved = 0.0
    for k in range(len(o)):
        vv = loop[o[k]]
        newp = O + np.dot([c2[0] + rr[k] * math.cos(p[k]), c2[1] + rr[k] * math.sin(p[k])], [u, v]) + hh[k] * n
        d = float(np.linalg.norm(newp - np.array(vv.co[:])))
        if d > max_move:
            continue
        moved = max(moved, d)
        vv.co = Vector(newp)
    r2, h2 = r.copy(), h.copy()
    r2[o] = rr
    h2[o] = hh
    return r2, h2, moved


def smooth_circ(th, val, win):
    out = np.empty_like(val)
    for i in range(len(th)):
        d = np.abs((th - th[i] + math.pi) % (2 * math.pi) - math.pi)
        m = d <= win
        out[i] = float(val[m].mean()) if m.any() else float(val[i])
    return out


def interp(th_s, val_s, q):
    ths = np.concatenate([th_s - 2 * math.pi, th_s, th_s + 2 * math.pi])
    vs = np.concatenate([val_s, val_s, val_s])
    return np.interp(q, ths, vs)


def remove_rim_spikes(bm, rim, max_passes=10):
    """Zacken am Rand entfernen: Randpunkte, an denen nur eine Flaeche haengt oder deren
    Innenwinkel < 30 Grad ist. Loescht die Flaeche am Zackenpunkt und nimmt den Punkt aus der
    Randliste. max. max_passes Durchgaenge. Gibt (Anzahl, neuer Rand) zurueck."""
    removed = 0
    rim = list(rim)
    for _ in range(max_passes):
        n = len(rim)
        if n < 3:
            break
        kill = set()
        for i, v in enumerate(rim):
            a = rim[(i - 1) % n].co - v.co
            b = rim[(i + 1) % n].co - v.co
            if len(v.link_faces) <= 1 or a.length < 1e-12 or b.length < 1e-12 or math.degrees(a.angle(b)) < 30.0:
                kill.update(v.link_faces)
        if not kill:
            break
        old = set(rim)
        bmesh.ops.delete(bm, geom=list(kill), context="FACES_ONLY")
        loose_e = [e for e in bm.edges if not e.link_faces]
        if loose_e:
            bmesh.ops.delete(bm, geom=loose_e, context="EDGES")
        loose_v = [v for v in bm.verts if not v.link_edges]
        if loose_v:
            bmesh.ops.delete(bm, geom=loose_v, context="VERTS")
        removed += len(kill)
        # the rim is now the open loop that shares the most points with the old one
        cands = [lp for lp in loops_of(bm) if any(v in old for v in lp)]
        if not cands:
            return removed, []
        rim = max(cands, key=lambda lp: sum(1 for v in lp if v in old))
    return removed, rim

def build_reference_band(bm, A_loop, B_loop, n_axis, g, relax=2, taubin=6, star_check=True):
    n = np.asarray(n_axis, dtype=np.float64)
    n = n / (float(np.linalg.norm(n)) or 1.0)
    A = list(A_loop)
    B = list(B_loop)
    if len(A) < 3 or len(B) < 3:
        raise ValueError("NOT_STAR_SHAPED: too few border points")
    spikesA, A = remove_rim_spikes(bm, A)
    spikesB, B = remove_rim_spikes(bm, B)
    if len(A) < 3 or len(B) < 3:
        raise ValueError("NOT_STAR_SHAPED: too few border points after removing spikes")
    PA = np.array([vv.co[:] for vv in A], dtype=np.float64)
    PB = np.array([vv.co[:] for vv in B], dtype=np.float64)
    O = PA.mean(0)
    ref = np.array([1.0, 0.0, 0.0]) if abs(float(n[0])) < 0.9 else np.array([0.0, 1.0, 0.0])
    u = np.cross(ref, n)
    u /= (float(np.linalg.norm(u)) or 1.0)
    v = np.cross(n, u)

    def polar(P):
        d = np.asarray(P, dtype=np.float64) - O
        return d @ u, d @ v, d @ n

    x, y, _ = polar(PA)
    c2 = np.array([(x.min() + x.max()) * 0.5, (y.min() + y.max()) * 0.5])

    def rth(P):
        x, y, h = polar(P)
        dx, dy = x - c2[0], y - c2[1]
        return np.hypot(dx, dy), np.mod(np.arctan2(dy, dx), 2 * math.pi), h

    rA_, thA_, hA_ = rth(PA)
    R = float(rA_.mean())

    if star_check:
        for nm, P in (("A", PA), ("B", PB)):
            ok, span = check_star(rth(P)[1])
            if not ok or span < 0.85 * 2 * math.pi:
                raise ValueError("NOT_STAR_SHAPED: border %s is not star-shaped around the axis "
                                 "(winding %.0f degrees)" % (nm, math.degrees(span)))

    rA, thA, hA, trA, tzA = rim_profile(A, PA, rth, +1, set(A))
    rB, thB, hB, trB, tzB = rim_profile(B, PB, rth, -1, set(B))
    trB, tzB = -trB, -tzB
    oA, pA = order(thA)
    oB, pB = order(thB)

    pA, thA, kA, mvA = _untangle(A, oA, pA, rA, hA, thA, O, u, v, n, c2, 0.0037)
    pB, thB, kB, mvB = _untangle(B, oB, pB, rB, hB, thB, O, u, v, n, c2, 0.0037)
    rA, hA, mvRA = _relax_rim(A, oA, pA, rA, hA, relax, O, u, v, n, c2, 0.005)
    rB, hB, mvRB = _relax_rim(B, oB, pB, rB, hB, relax, O, u, v, n, c2, 0.005)

    PA = np.array([vv.co[:] for vv in A], dtype=np.float64)
    PB = np.array([vv.co[:] for vv in B], dtype=np.float64)
    _, _, _, trA, tzA = rim_profile(A, PA, rth, +1, set(A))
    _, thA2, _, trB, tzB = rim_profile(B, PB, rth, -1, set(B))
    trB, tzB = -trB, -tzB
    thA = thA2 if False else thA

    win = 2.0 * (2 * math.pi / max(1, len(A)))
    trA, tzA = smooth_circ(thA, trA, win), smooth_circ(thA, tzA, win)
    trB, tzB = smooth_circ(thB, trB, win), smooth_circ(thB, tzB, win)

    def fix_tipped(tr, tz, th):
        """Kipper: Wand-Tangenten, die stark von der geglaetteten Nachbartangente abweichen,
        werden auf diese zurueckgesetzt (der Nachbar abseits der Naht wird nur ueber die Hoehe
        gewaehlt und kann dadurch kippen)."""
        sr, sz = smooth_circ(th, tr, win), smooth_circ(th, tz, win)
        a0 = np.arctan2(tz, tr)
        a1 = np.arctan2(sz, sr)
        d = np.abs((a0 - a1 + math.pi) % (2 * math.pi) - math.pi)
        bad = d > math.radians(30.0)
        tr = tr.copy()
        tz = tz.copy()
        tr[bad] = sr[bad]
        tz[bad] = sz[bad]
        return tr, tz, int(bad.sum())

    trA, tzA, fixA = fix_tipped(trA, tzA, thA)
    trB, tzB, fixB = fix_tipped(trB, tzB, thB)

    m, nB = len(A), len(B)
    hAm, hBm = float(np.median(hA)), float(np.median(hB))
    edgeA = float(np.mean(np.linalg.norm(np.roll(PA, -1, 0) - PA, axis=1)))
    L = max(2, int(round((hBm - hAm) / max(edgeA, 1e-9))))

    rings = []
    for k in range(1, L):
        t = k / L
        N = int(round(m + (nB - m) * t))
        q = 2 * math.pi * np.arange(N) / max(N, 1)
        ra, ha = interp(pA, rA[oA], q), interp(pA, hA[oA], q)
        rb, hb = interp(pB, rB[oB], q), interp(pB, hB[oB], q)
        chord = np.hypot(rb - ra, hb - ha)
        ta = np.stack([interp(pA, trA[oA], q), interp(pA, tzA[oA], q)])
        tb = np.stack([interp(pB, trB[oB], q), interp(pB, tzB[oB], q)])
        ta = ta / np.maximum(np.linalg.norm(ta, axis=0), 1e-12)
        tb = tb / np.maximum(np.linalg.norm(tb, axis=0), 1e-12)
        r = H00(t) * ra + H01(t) * rb + (H10(t) * ta[0] + H11(t) * tb[0]) * chord
        h = H00(t) * ha + H01(t) * hb + (H10(t) * ta[1] + H11(t) * tb[1]) * chord
        P = (O + np.outer(c2[0] + r * np.cos(q), u) + np.outer(c2[1] + r * np.sin(q), v)
             + np.outer(h, n))
        rings.append((P, q))

    layers = [([A[i] for i in oA], pA)]
    for P, q in rings:
        vs = [bm.verts.new(Vector(p)) for p in P]
        layers.append((vs, q))
    layers.append(([B[i] for i in oB], pB))

    newf = []
    for li in range(len(layers) - 1):
        Pv, Pt = layers[li]
        Qv, Qt = layers[li + 1]
        i = j = 0
        np_, nq = len(Pv), len(Qv)
        while i < np_ or j < nq:
            tp = Pt[(i + 1) % np_] + (2 * math.pi if i + 1 >= np_ else 0)
            tq = Qt[(j + 1) % nq] + (2 * math.pi if j + 1 >= nq else 0)
            if j >= nq or (i < np_ and tp <= tq):
                f = (Pv[i % np_], Pv[(i + 1) % np_], Qv[j % nq])
                i += 1
            else:
                f = (Pv[i % np_], Qv[(j + 1) % nq], Qv[j % nq])
                j += 1
            newf.append(bm.faces.new(f))

    # Orientierung einmal gegen den Körper abgleichen
    try:
        e0 = bm.edges.get((layers[0][0][0], layers[0][0][1]))
        fb = [f for f in e0.link_faces if f not in set(newf)][0]
        fn = [f for f in e0.link_faces if f in set(newf)][0]

        def dirn(f, a, b):
            vs = list(f.verts)
            i = vs.index(a)
            return vs[(i + 1) % len(vs)] is b

        if dirn(fb, *e0.verts) == dirn(fn, *e0.verts):
            for f in newf:
                f.normal_flip()
    except Exception:
        pass
    bm.normal_update()

    # Taubin nur auf den neuen Ringpunkten
    ringv = [vv for vs, _ in layers[1:-1] for vv in vs]
    for _ in range(max(0, int(taubin))):
        for lam in (0.5, -0.53):
            new_co = {}
            for vv in ringv:
                if not vv.is_valid:
                    continue
                nb = [e.other_vert(vv).co for e in vv.link_edges]
                if not nb:
                    continue
                avg = sum(nb, Vector()) / len(nb)
                new_co[vv] = vv.co + lam * (avg - vv.co)
            for vv, c in new_co.items():
                vv.co = c

    # kleine Restlöcher nahe der Naht schließen
    filled = 0
    cA_ = PA.mean(0)
    for lp in loops_of(bm):
        P = np.array([vv.co[:] for vv in lp], dtype=np.float64)
        if len(lp) < 0.5 * len(A) and float(np.linalg.norm(P.mean(0) - cA_)) < 1.5 * R:
            edges = list({e for vv in lp for e in vv.link_edges if e.is_boundary})
            res = bmesh.ops.holes_fill(bm, edges=edges, sides=0)
            bmesh.ops.triangulate(bm, faces=res.get("faces", ()))
            filled += 1
    bm.normal_update()

    Aset, Bset = set(A), set(B)
    band = set(newf)

    # Entartete Flaechen (Flaeche < 1e-3 * Median der Umgebung) haben keine definierte Normale
    # und zaehlen nicht in die Winkelmessung.
    _nb = []
    for f in newf:
        for e in f.edges:
            _nb.extend(x for x in e.link_faces if x is not f)
    _areas = [f.calc_area() for f in newf] + [f.calc_area() for f in _nb]
    med_area = float(np.median(_areas)) if _areas else 0.0
    degenerate = 0

    def ang(e):
        nonlocal degenerate
        fs = list(e.link_faces)
        if len(fs) != 2:
            return None
        if med_area > 0.0 and any(f.calc_area() < 1e-3 * med_area for f in fs):
            degenerate += 1
            return None
        a, b = fs[0].normal, fs[1].normal
        if a.length < 1e-9 or b.length < 1e-9:
            return None
        return math.degrees(a.angle(b))

    inner, rimA, rimB = [], [], []
    worst_b = (0.0, None)
    for f in newf:
        if not f.is_valid:
            continue
        for e in f.edges:
            a = ang(e)
            if a is None:
                continue
            if all(x in Aset for x in e.verts):
                rimA.append(a)
            elif all(x in Bset for x in e.verts):
                rimB.append(a)
                if a > worst_b[0]:
                    worst_b = (a, tuple(round(float(v), 3) for v in ((e.verts[0].co + e.verts[1].co) / 2)))
            else:
                inner.append(a)

    def stat(a):
        a = np.asarray(a, dtype=np.float64)
        if a.size == 0:
            return {"n": 0, "median": 0.0, "p99": 0.0, "max": 0.0, "n35": 0}
        return {"n": int(a.size), "median": float(np.median(a)), "p99": float(np.percentile(a, 99)),
                "max": float(a.max()), "n35": int((a >= 35).sum())}

    info = {
        "L": int(L), "m": int(m), "n": int(nB),
        "band": stat(inner), "angle_A": stat(rimA), "angle_B": stat(rimB),
        "rampA": int(kA), "rampB": int(kB), "moveA": float(mvA), "moveB": float(mvB),
        "relax_move": float(max(mvRA, mvRB)), "filled": int(filled),
        "max_inner": float(max(inner) if inner else 0.0), "fixed_tangents": int(fixA + fixB),
        "max_A": float(max(rimA) if rimA else 0.0),
        "max_B": float(max(rimB) if rimB else 0.0), "worst_B": worst_b, "degenerate_faces_ignored": int(degenerate), "median_face_area": med_area, "rim_spikes_removed": int(spikesA + spikesB),
    }
    return newf, info
