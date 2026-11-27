# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""part_merge: weld a part placed by part_fit into its body, so both become one mesh without a visible seam.

Works for any shape (head on neck, hand on arm, handle on cup, branch on trunk):
  1. rim A  = the body's open loop the part plugs (nearest to the stored attachment point)
  2. axis   = normal of rim A, pointing into the part
  3. rim B  = the part with every point below a gap g above rim A removed (no bisect, no slivers)
  4. band   = Hermite rings from A to B per angle, zipped by angle, smoothed (seam_band.py)
  5. check  = seam closed, no new non-manifold edges, nothing outside the band moved, no folds;
              otherwise everything is rolled back
Each face remembers where it came from: integer face attribute `chisel_part` (0 = body, 1.. = merged
parts), names in the object's custom property `chisel_parts`.
"""

import math
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, kdtree

from . import seam_band
from .blender_ops import ToolError, analyze_object, ensure_object_mode, get_object, tri_count
from .fitting import _world

MAX_MEDIAN_DEG = 5.0   # the band must be smooth on average
MAX_FOLD_DEG = 150.0   # no face may flip over at or inside the band
TUBE_GROW, TUBE_SHARE = 1.3, 0.2  # see _tube_end
RECUT = True      # cut a torn hole of the body clean (whole faces above a plane across the tube) before bridging
TORN = 0.5        # ... when its tears reach deeper than this share of the hole radius


def _edge_share(mesh, threshold=35.0):
    """share of edges whose faces meet at >= threshold degrees (roughness of the original mesh)"""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.normal_update()
    tot = bad = 0
    for e in bm.edges:
        fs = e.link_faces
        if len(fs) != 2 or fs[0].normal.length < 1e-9 or fs[1].normal.length < 1e-9:
            continue
        tot += 1
        bad += math.degrees(fs[0].normal.angle(fs[1].normal)) >= threshold
    bm.free()
    return bad / tot if tot else 0.0


def _loop_frame(pts):
    c = pts.mean(0)
    _, sv, vt = np.linalg.svd(pts - c, full_matrices=False)
    r = float(np.linalg.norm(pts - c, axis=1).mean())
    return c, vt[2], r


def _max_shift(anchors, obj):
    if not len(anchors):
        return 0.0
    after = _world(obj)
    kd = kdtree.KDTree(len(after))
    for i, p in enumerate(after):
        kd.insert(p, i)
    kd.balance()
    return max(kd.find(tuple(map(float, a)))[2] for a in anchors)


def _dup(obj, name):
    o = obj.copy()
    o.data = obj.data.copy()
    o.name = name
    for c in obj.users_collection:
        c.objects.link(o)
    return o


def part_merge(project, object, part, band=None, keep_part=False):
    t_start = time.time()
    ensure_object_mode()
    body = get_object(object, mesh=True)
    new = get_object(part, mesh=True)
    if body == new:
        raise ToolError("object and part must be different objects")
    if new.get("chisel_on") != body.name:
        raise ToolError(f"{new.name} was not fitted to {body.name} (chisel_on is {new.get('chisel_on')!r}); "
                        "run part_fit first, and pass the body as object and the part as part")
    names = (body.name, new.name)
    tris_before = tri_count(body.data) + tri_count(new.data)
    if keep_part:
        body = _dup(body, f"{body.name}_merged")
        new = _dup(new, f"{new.name}_merge_copy")

    mw_body = np.array(body.matrix_world)
    inv_body = np.linalg.inv(mw_body)
    part_world = _world(new)
    attach = new.get("chisel_attach_point")
    target = np.array([float(x) for x in attach]) if attach is not None and len(attach) == 3 else part_world.mean(0)
    size = float(np.ptp(part_world, axis=0).max())

    bm = bmesh.new()
    bm.from_mesh(body.data)
    loops = seam_band.loops_of(bm)
    if not loops:
        bm.free()
        raise ToolError(f"{body.name} has no open hole: part_merge needs the hole part_fit cut")
    lo, hi = part_world.min(0) - 0.15 * size, part_world.max(0) + 0.15 * size
    cands = []
    for lp in loops:
        loc = np.array([v.co[:] for v in lp])
        c = loc.mean(0) @ mw_body[:3, :3].T + mw_body[:3, 3]
        cands.append((bool(np.all((c >= lo) & (c <= hi))), float(np.linalg.norm(c - target)), lp, loc))
    inside = [c for c in cands if c[0]]
    best = min(inside or cands, key=lambda c: c[1])
    if not best[0] and best[1] > 0.6 * size:
        bm.free()
        raise ToolError(f"No hole of {body.name} lies at {new.name} (nearest is {best[1]:.3f} m away)")
    A_loop, PA = best[2], best[3]

    A_idx = [v.index for v in A_loop]
    bm.free()

    # frame in body space: axis from rim A, pointing into the part
    O, n, R = _loop_frame(PA)
    Pp = part_world @ inv_body[:3, :3].T + inv_body[:3, 3]
    if float((Pp.mean(0) - O) @ n) < 0:
        n = -n
    hA = (PA - O) @ n
    # tube direction as a person sees it: from the body around the hole to the part around it (a jagged or
    # slanted hole gives no reliable plane). Used to compare cross-sections.
    Pbl = np.array([x.co[:] for x in body.data.vertices])
    nb_ = Pbl[np.linalg.norm(Pbl - O, axis=1) < 3 * R]
    np_ = Pp[np.linalg.norm(Pp - O, axis=1) < 3 * R]
    nt = (np_.mean(0) if len(np_) else Pp.mean(0)) - (nb_.mean(0) if len(nb_) else O)
    nt /= (np.linalg.norm(nt) or 1.0)
    if band and band > 0:
        gaps = [float(band)]
        tube = None
    else:
        # a thickness or offset step between hole and part spreads over a longer band, but the band may use up
        # only the part's tube-like neck (wrist, neck, stem): it ends where the part widens (palm, jaw, hairline)
        tube = _tube_end(Pp, PA, O, n, R, float(hA.max())) - float(np.median(hA))
        gaps = [x for x in (2.0 * R, 1.6 * R, 1.3 * R, 1.0 * R, 0.8 * R) if x <= tube] + [0.6 * R]

    # outside-band anchors for the preservation check, roughness of the originals for the angle check
    bw = _world(body)
    A_world = PA @ mw_body[:3, :3].T + mw_body[:3, 3]
    seam_d = np.full(len(bw), np.inf)
    for i in range(0, len(A_world)):
        seam_d = np.minimum(seam_d, np.linalg.norm(bw - A_world[i], axis=1))
    far = np.where(seam_d > 1.5 * (R + max(gaps)))[0]
    if len(far) > 3000:
        far = np.random.default_rng(0).choice(far, 3000, replace=False)
    anchors = bw[far]
    rough = max(_edge_share(body.data), _edge_share(new.data))
    nm_before = analyze_object(body)["non_manifold_edges"]
    parts = list(body.get("chisel_parts", []) or [])
    if names[1] not in parts:
        parts.append(names[1])
    idx = parts.index(names[1]) + 1
    snap = body.data.copy()
    tried = []
    for g in gaps:
        problem, binfo, a, shift = _attempt(body, new, A_idx, PA, O, n, nt, R, hA, g, idx, rough, nm_before, anchors,
                                            mw_body, inv_body)
        tried.append({"gap_m": round(g, 4), "result": problem or "ok"})
        if not problem:
            break
        if a is not None:  # this attempt was written: undo it
            old = body.data
            body.data = snap.copy()
            if old.users == 0:
                bpy.data.meshes.remove(old)
    if problem:
        old = body.data
        body.data = snap
        if old.users == 0:
            bpy.data.meshes.remove(old)
        if keep_part:
            for o in (body, new):
                m = o.data
                bpy.data.objects.remove(o, do_unlink=True)
                if m.users == 0:
                    bpy.data.meshes.remove(m)
        raise ToolError(problem + "; nothing was changed" +
                        ("" if len(tried) == 1 else f" (tried gaps {[t['gap_m'] for t in tried]} m)"))
    body["chisel_parts"] = parts
    old = body.get("chisel_seams")
    seams = old.to_dict() if hasattr(old, "to_dict") else {}
    seams[names[1]] = {"gap": float(g), "radius": float(R)}
    body["chisel_seams"] = seams
    bpy.data.meshes.remove(snap)
    m = new.data
    bpy.data.objects.remove(new, do_unlink=True)
    if m.users == 0:
        bpy.data.meshes.remove(m)
    A_loop = A_idx
    inner, share = binfo["band"], binfo["share"]
    r1 = lambda x: round(float(x), 1)  # noqa: E731
    return {
        "object": body.name,
        "part": names[1],
        "part_index": idx,
        "seam": {"rim_body_points": len(A_loop), "rim_part_points": binfo["n"], "gap_m": round(g, 4),
                 "rings": binfo["L"]},
        "angles_deg": {"band_median": round(inner["median"], 2), "band_max": r1(inner["max"]),
                       "body_side_max": r1(binfo["max_A"]), "part_side_max": r1(binfo["max_B"]),
                       "band_edges_over_35_pct": r1(100 * share), "originals_over_35_pct": r1(100 * rough)},
        "gaps_tried": tried,
        "recut": binfo.get("recut"),
        "tube_m": None if tube is None else round(tube, 4),
        "rim_spikes_removed": binfo.get("rim_spikes_removed", 0),
        "small_holes_filled": binfo.get("filled", 0),
        "degenerate_faces_ignored": binfo.get("degenerate_faces_ignored", 0),
        "after": {"boundary_edges": a["boundary_edges"], "non_manifold_edges": a["non_manifold_edges"],
                  "parts": a["parts"]},
        "max_shift_outside_band_mm": round(1000 * shift, 3),
        "tris_before": tris_before,
        "tris_after": a["tris"],
        "seconds": round(time.time() - t_start, 1),
    }


def _tube_end(Pp, PA, O, n, R, h_top):
    """height along the axis where the part stops being a tube of about the seam's width"""
    # per direction around the axis: a jaw or a palm widens only on some sides, a thumb only on a narrow one.
    # The tube ends where TUBE_SHARE of the directions reach TUBE_GROW times the hole radius.
    nb = 24
    d = Pp - O
    h = d @ n
    u = np.cross([1.0, 0, 0] if abs(n[0]) < 0.9 else [0, 1.0, 0], n)
    u /= np.linalg.norm(u)
    v = np.cross(n, u)
    x, y = d @ u, d @ v
    r = np.hypot(x, y)
    b = (np.mod(np.arctan2(y, x), 2 * np.pi) / (2 * np.pi) * nb).astype(int) % nb
    step = R / 6
    da = PA - O  # reference: the hole itself, per direction
    ra = np.zeros(nb)
    np.maximum.at(ra, (np.mod(np.arctan2(da @ v, da @ u), 2 * np.pi) / (2 * np.pi) * nb).astype(int) % nb,
                  np.hypot(da @ u, da @ v))
    r0 = np.where(ra > 0, ra, np.nan)
    hk = h_top + step
    while hk < h_top + 3 * R:
        m = (np.abs(h - hk) < step / 2) & (r < 3 * R)
        if m.sum() < 12:
            return hk
        rb = np.zeros(nb)
        np.maximum.at(rb, b[m], r[m])
        if (rb > TUBE_GROW * np.nan_to_num(r0, nan=np.inf)).sum() >= TUBE_SHARE * nb:
            return hk
        hk += step
    return hk


def _recut(bm, A_loop, O, nt, R):
    """clean up the body's torn hole like a person would (select and delete): every face near the hole that
    reaches above a plane across the tube direction, just below the deepest tear, goes. Whole faces only, no
    cutting: the new rim is even down to the triangle size. Returns the new rim loop, or None."""
    On = np.asarray(O)
    PA = np.array([v.co[:] for v in A_loop])
    hA_t = (PA - On) @ nt
    if float(hA_t.mean() - hA_t.min()) < TORN * R:  # an even enough hole stays as it is
        return None
    hp = float(hA_t.min()) - 0.05 * R

    def above(v):
        d = np.array(v.co[:]) - On
        h = float(d @ nt)
        return h > hp and float(np.linalg.norm(d - h * nt)) < 1.6 * R
    # the body near the hole that lies above the plane, reached from the hole over the surface
    seen = {v for v in A_loop if above(v)} or set(A_loop)
    stack = list(seen)
    while stack:
        a = stack.pop()
        for e in a.link_edges:
            b = e.other_vert(a)
            if b not in seen and above(b):
                seen.add(b)
                stack.append(b)
    kill = {f for v in seen for f in v.link_faces}
    for _ in range(6):
        if not kill:
            break
        bmesh.ops.delete(bm, geom=list(kill), context="FACES_ONLY")
        loose_e = [e for e in bm.edges if not e.link_faces]
        if loose_e:
            bmesh.ops.delete(bm, geom=loose_e, context="EDGES")
        loose_v = [v for v in bm.verts if not v.link_edges]
        if loose_v:
            bmesh.ops.delete(bm, geom=loose_v, context="VERTS")
        # points where two holes touch (more than two open edges) or teeth with one face: take them away too
        kill = set()
        near = [v for v in bm.verts if v.is_boundary and
                float(np.linalg.norm(np.array(v.co[:]) - On)) < 2.5 * R]
        for v in near:
            nb = sum(1 for e in v.link_edges if e.is_boundary)
            if nb > 2 or len(v.link_faces) == 1:
                kill.update(v.link_faces)
    loops = seam_band.loops_of(bm)
    if not loops:
        return None
    co = On + hp * nt
    return min(loops, key=lambda lp: float(np.linalg.norm(np.array([v.co[:] for v in lp]).mean(0) - co)))


def _attempt(body, new, A_idx, PA, O, n, nt, R, hA, g, idx, rough, nm_before, anchors, mw_body, inv_body):
    """one try on a fresh copy with the part cut g above the hole; on success the body holds
    the result"""
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.verts.ensure_lookup_table()
    A_loop = [bm.verts[i] for i in A_idx]
    # the part is cut where the original hole is (it reaches only that far into the body)
    hcut = max(float(np.median(hA)) + g, float(hA.max()) + 0.5 * g)
    O_cut, n_cut = O, n
    recut = None
    if RECUT:
        A_new = _recut(bm, A_loop, O, nt, R)
        if A_new:
            recut = {"rim_points_before": len(A_loop), "rim_points": len(A_new)}
            A_loop = A_new
            PA = np.array([v.co[:] for v in A_loop])
            O, n, R = _loop_frame(PA)
            if float(n @ nt) < 0:
                n = -n
            hA = (PA - O) @ n
    bp = bmesh.new()
    bp.from_mesh(new.data)
    bp.transform(Matrix((inv_body @ np.array(new.matrix_world)).tolist()))
    kill = [v for v in bp.verts if float((np.array(v.co[:]) - O_cut) @ n_cut) < hcut]
    bmesh.ops.delete(bp, geom=kill, context="VERTS")
    if not bp.faces:
        bp.free()
        bm.free()
        return f"Nothing of {new.name} is left above the seam: is the part really in that hole?", None, None, 0
    tmp = bpy.data.meshes.new("_chisel_merge")
    bp.to_mesh(tmp)
    bp.free()
    # face origin attribute: earlier merges keep their numbers, this part gets the next one
    lay = bm.faces.layers.int.get("chisel_part") or bm.faces.layers.int.new("chisel_part")
    nv, nf = len(bm.verts), len(bm.faces)
    bm.from_mesh(tmp)
    bpy.data.meshes.remove(tmp)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    part_verts = set(bm.verts[nv:])
    for f in bm.faces[nf:]:
        f[lay] = idx
    # rim B: the part's open loop that encloses the most area around the axis
    u = np.cross([1.0, 0, 0] if abs(n[0]) < 0.9 else [0, 1.0, 0], n)
    u /= np.linalg.norm(u)
    v = np.cross(n, u)
    open_part = [lp for lp in seam_band.loops_of(bm) if all(x in part_verts for x in lp)]
    if not open_part:
        bm.free()
        return f"{new.name} has no open end after the cut", None, None, 0
    B_loop = max(open_part, key=lambda lp: seam_band.enclosed(np.array([x.co[:] for x in lp]), u, v))
    try:
        faces, binfo = seam_band.build_reference_band(bm, A_loop, B_loop, n, g, relax=2, taubin=6)
        binfo["recut"] = recut
    except ValueError as exc:
        bm.free()
        return str(exc), None, None, 0
    for f in faces:
        if f.is_valid:
            f[lay] = idx
    for f in bm.faces:
        f.smooth = True
    inner = binfo["band"]
    fold = max(inner["max"], binfo["max_A"], binfo["max_B"])
    share = inner["n35"] / max(1, inner["n"])
    binfo["share"], binfo["rough"], binfo["gap"] = share, rough, g
    if inner["median"] >= MAX_MEDIAN_DEG or fold >= MAX_FOLD_DEG or share > rough + 0.02:
        bm.free()
        return (f"ANGLE: band median {inner['median']:.1f} deg (max {MAX_MEDIAN_DEG}), biggest fold "
                f"{fold:.1f} deg (max {MAX_FOLD_DEG}), edges >= 35 deg {100 * share:.1f} % "
                f"(originals {100 * rough:.1f} %)"), binfo, None, 0
    bm.to_mesh(body.data)
    bm.free()
    body.data.update()
    # self-check on the written mesh: seam closed, no new non-manifold edges, nothing else moved
    a = analyze_object(body)
    bm2 = bmesh.new()
    bm2.from_mesh(body.data)
    c_world = O @ mw_body[:3, :3].T + mw_body[:3, 3]
    open_near = 0
    for e in bm2.edges:
        if e.is_boundary:
            mid = np.array(((e.verts[0].co + e.verts[1].co) / 2)[:]) @ mw_body[:3, :3].T + mw_body[:3, 3]
            open_near += float(np.linalg.norm(mid - c_world)) < R + g
    bm2.free()
    shift = _max_shift(anchors, body)
    if open_near:
        return f"TOPOLOGY: the seam is not closed ({open_near} open edges at the seam)", binfo, a, shift
    if a["non_manifold_edges"] > nm_before:
        return "TOPOLOGY: new non-manifold edges at the seam", binfo, a, shift
    if shift > 1e-4:
        return f"PRESERVATION: {1000 * shift:.2f} mm moved outside the band", binfo, a, shift
    return None, binfo, a, shift
