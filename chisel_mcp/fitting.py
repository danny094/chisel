# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""part_fit: put a detailed part where the coarse model has a rough version of it, for any shape.

The coarse model (e.g. a whole figure from one generator run) already has every part in the right place, size
and orientation, just blurry. A separately generated detailed part (hand, wheel, lamp) is aligned to that rough
region instead of following rules about what the part is:
  1. region  = model points inside a box on the reference the model came from (or named/painted parts)
  2. measure = principal axes and extents of region and part
  3. align   = 24 start rotations (every axis assignment), each refined by ICP with scale
  4. facing  = the side the generator saw must face the camera of the detail image (silhouettes cannot tell
               front from back of a flat part)
  5. check   = silhouette overlap (IoU) in every reference view; the scale is chosen here
  6. cut     = where the model continues outside the region is the attachment; coarse geometry beyond that
               plane and covered by the part goes, the part is trimmed with a small overlap into the model
"""

import itertools
import time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

from .blender_ops import ToolError, ensure_object_mode, get_object, r3, tri_count

TOWARD = {"front": (0, -1, 0), "back": (0, 1, 0), "side": (1, 0, 0), "left": (-1, 0, 0)}  # toward the camera
# a detail photo may also look down or up at the part (back of a hand in T-pose = top)
DETAIL = dict(TOWARD, top=(0, 0, 1), bottom=(0, 0, -1))
PART_TRIS = 150000  # safety cap for huge generator output; the fit itself samples points


# ------------------------------------------------------------------ helpers
def _world(obj):
    co = np.empty(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get("co", co)
    m = np.array(obj.matrix_world)
    return co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]


def _load_mask(path):
    """figure pixels of a reference: different from the backdrop color seen at the border (or opaque)"""
    img = bpy.data.images.load(str(path), check_existing=False)
    try:
        w, h = img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
    finally:
        bpy.data.images.remove(img)
    px = px.reshape(h, w, 4)[::-1]
    alpha = px[..., 3]
    if alpha.min() < 0.5:
        return alpha > 0.5
    rgb = px[..., :3]
    border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
    bg = np.median(border, axis=0)
    return np.abs(rgb - bg).max(axis=2) > 0.12


def _uv(pts, view, mirror=1.0):
    u = {"front": pts[:, 0], "back": -pts[:, 0], "side": pts[:, 1], "left": -pts[:, 1]}[view] * mirror
    return np.stack([u, pts[:, 2]], axis=1)


def _splat(pix, win, close=2):
    x0, y0, x1, y1 = win
    m = np.zeros((max(1, y1 - y0), max(1, x1 - x0)), bool)
    ij = np.round(pix).astype(int)
    ok = (ij[:, 0] >= x0) & (ij[:, 0] < x1) & (ij[:, 1] >= y0) & (ij[:, 1] < y1)
    m[ij[ok, 1] - y0, ij[ok, 0] - x0] = True

    def dil(a, n):
        for _ in range(n):
            b = a.copy()
            b[1:] |= a[:-1]; b[:-1] |= a[1:]; b[:, 1:] |= a[:, :-1]; b[:, :-1] |= a[:, 1:]
            a = b
        return a
    return ~dil(~dil(m, close), close - 1)


def _iou(a, b):
    return float((a & b).sum() / max(1, (a | b).sum()))


class _View:
    """pixels <- world for one reference view; scale from the model height, mirror chosen by the silhouette"""

    def __init__(self, rid, view, path, body_pts, rng):
        self.rid, self.view = rid, view
        self.mask = _load_mask(path)
        if not self.mask.any():
            raise ToolError(f"Reference {rid}: no figure found (backdrop only)")
        ys, xs = np.where(self.mask)
        self.box = (xs.min(), ys.min(), xs.max(), ys.max())
        sample = body_pts[rng.choice(len(body_pts), min(len(body_pts), 60000), replace=False)]
        best = None
        for mirror in ([1.0] if view in ("front", "back") else [1.0, -1.0]):
            self.mirror = mirror
            self._fit(body_pts)
            h, w = self.mask.shape
            score = _iou(_splat(self(sample), (0, 0, w, h)), self.mask)
            if best is None or score > best[0]:
                best = (score, mirror)
        self.body_iou, self.mirror = best
        self._fit(body_pts)

    def _fit(self, body_pts):
        x0, y0, x1, y1 = self.box
        p = _uv(body_pts, self.view, self.mirror)
        self.k = (y1 - y0) / max(1e-9, p[:, 1].max() - p[:, 1].min())
        self.ucen = (p[:, 0].max() + p[:, 0].min()) / 2
        self.zmin = p[:, 1].min()
        self.cx, self.y1 = (x0 + x1) / 2, y1

    def __call__(self, pts):
        q = _uv(pts, self.view, self.mirror)
        return np.stack([self.cx + (q[:, 0] - self.ucen) * self.k, self.y1 - (q[:, 1] - self.zmin) * self.k], axis=1)

    def refine(self, pts, rng):
        """the image may show more than the model (helmet, backpack): tune scale and sideways shift by overlap,
        feet stay on the image's lowest figure row"""
        sample = pts[rng.choice(len(pts), min(len(pts), 20000), replace=False)]
        m4 = self.mask[::4, ::4]
        win = (0, 0, m4.shape[1], m4.shape[0])
        k0, cx0 = self.k, self.cx
        best = (-1.0, 1.0, 0)
        for f in np.arange(0.86, 1.061, 0.02):
            for dx in range(-48, 49, 4):
                self.k, self.cx = k0 * f, cx0 + dx
                sc = _iou(_splat(self(sample) / 4, win, close=1), m4)
                if sc > best[0]:
                    best = (sc, f, dx)
        self.k, self.cx = k0 * best[1], cx0 + best[2]
        self.body_iou = best[0]

    def shift(self, pts, rng, k):
        """keep scale k, tune only the sideways shift (1 px steps)"""
        sample = pts[rng.choice(len(pts), min(len(pts), 20000), replace=False)]
        m4 = self.mask[::4, ::4]
        win = (0, 0, m4.shape[1], m4.shape[0])
        self.k, cx0, best = k, self.cx, (-1.0, 0)
        for dx in range(-16, 17):
            self.cx = cx0 + dx
            sc = _iou(_splat(self(sample) / 4, win, close=1), m4)
            if sc > best[0]:
                best = (sc, dx)
        self.cx, self.body_iou = cx0 + best[1], best[0]

    def axis(self):
        """world direction of the image's x axis"""
        a = {"front": (1, 0, 0), "back": (-1, 0, 0), "side": (0, 1, 0), "left": (0, -1, 0)}[self.view]
        return np.array(a, float) * self.mirror

    def unproject(self, px, py):
        """pixel -> (position along axis(), z)"""
        return (px - self.cx) / self.k + self.ucen, (self.y1 - py) / self.k + self.zmin


def _nn(a, b):
    idx = np.empty(len(a), int)
    dist = np.empty(len(a))
    for i in range(0, len(a), 512):
        d = ((a[i:i + 512, None, :] - b[None, :, :]) ** 2).sum(-1)
        j = d.argmin(1)
        idx[i:i + 512] = j
        dist[i:i + 512] = np.sqrt(d[np.arange(len(j)), j])
    return idx, dist


def _umeyama(src, dst):
    ms, md = src.mean(0), dst.mean(0)
    sc, dc = src - ms, dst - md
    u, sv, vt = np.linalg.svd(dc.T @ sc / len(src))
    e = np.diag([1, 1, np.sign(np.linalg.det(u) * np.linalg.det(vt))])
    rot = u @ e @ vt
    s = np.trace(np.diag(sv) @ e) / max(1e-12, (sc ** 2).sum(1).mean())
    return s, rot


def _icp(q, p, s, rot, t, s_lo, s_hi, iters, keep=0.8, fixed=False):
    """similarity ICP part q -> region p, symmetric and trimmed (ignores the worst 20 % both ways)"""
    for _ in range(iters):
        qt = s * q @ rot.T + t
        i_f, d_f = _nn(qt, p)
        i_b, d_b = _nn(p, qt)
        kf, kb = d_f <= np.quantile(d_f, keep), d_b <= np.quantile(d_b, keep)
        src = np.vstack([q[kf], q[i_b[kb]]])
        dst = np.vstack([p[i_f[kf]], p[kb]])
        s_new, rot = _umeyama(src, dst)
        s = s if fixed else float(np.clip(s_new, s_lo, s_hi))
        t = dst.mean(0) - s * rot @ src.mean(0)
    qt = s * q @ rot.T + t
    _, d_f = _nn(qt, p)
    _, d_b = _nn(p, qt)
    trim = lambda d: float(np.sort(d)[: max(1, int(len(d) * keep))].mean())
    return s, rot, t, (trim(d_f) + trim(d_b)) / 2


def _frame(x):
    c = x.mean(0)
    _, _, vt = np.linalg.svd(x - c, full_matrices=False)
    ext = [float(((x - c) @ a).max() - ((x - c) @ a).min()) for a in vt]
    return c, vt, ext


def _reduce(obj):
    tris = tri_count(obj.data)
    if tris <= PART_TRIS * 1.2:
        return tris
    dec = obj.modifiers.new("chisel_reduce", "DECIMATE")
    dec.ratio = PART_TRIS / tris
    small = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    obj.modifiers.remove(dec)
    big = obj.data
    small.name = big.name
    obj.data = small
    if big.users == 0:
        bpy.data.meshes.remove(big)
    return tri_count(obj.data)


def _islands_drop(bm, max_share=0.01):
    """delete loose islands the cut left behind (tiny compared to the whole mesh)"""
    seen, islands = set(), []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, comp = [v], []
        seen.add(v.index)
        while stack:
            a = stack.pop()
            comp.append(a)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b.index not in seen:
                    seen.add(b.index)
                    stack.append(b)
        islands.append(comp)
    islands.sort(key=len, reverse=True)
    loose = [v for comp in islands[1:] if len(comp) < max_share * len(bm.verts) for v in comp]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    return len(loose)


# ------------------------------------------------------------------ tool
def part_fit(project, object, part, region_box=None, region_reference=None, region_parts=None, detail_view=None,
             views="auto", cut=None, join=False, overlap=None, mode="replace"):
    t_start = time.time()
    ensure_object_mode()
    body = get_object(object, mesh=True)
    new = get_object(part, mesh=True)
    if body == new:
        raise ToolError("object and part must be different objects")
    if detail_view is not None and detail_view not in DETAIL:
        raise ToolError(f"detail_view must be one of {', '.join(DETAIL)}")
    if mode not in ("replace", "add"):
        raise ToolError("mode must be replace (swap the model's rough version) or add (put a new part on the model)")
    add = mode == "add"
    if add and not region_box:
        raise ToolError("mode add needs region_box: where the part is on a reference that shows it")
    cut = (not add) if cut is None else bool(cut)
    rng = np.random.default_rng(0)
    warnings = []
    info = {"object": body.name, "part": new.name, "part_tris": _reduce(new)}

    bv = _world(body)
    # parts fitted earlier belong to the model's outline (a cut-off head changes the height used for the views)
    others = [_world(o) for o in bpy.data.objects
              if o.type == "MESH" and o != new and o.get("chisel_on") == body.name and len(o.data.vertices)]
    whole = np.vstack([bv] + others) if others else bv
    refs = {r["id"]: r for r in project.references()}

    def view_for(rid, view=None):
        ref = refs.get(rid)
        if ref is None:
            raise ToolError(f"Reference '{rid}' not found. Use references_list.")
        view = view or ref.get("view")
        if view not in TOWARD:
            raise ToolError(f"Reference {rid} has no view (front/back/side/left); pass views=[{{reference_id, view}}]")
        v = _View(rid, view, project.reference_file(rid), whole, rng)
        if add:
            v.refine(whole, rng)
        return v

    if views == "none":
        chosen = []
    elif views in (None, "auto"):
        chosen = [view_for(r["id"]) for r in refs.values() if r.get("view") in TOWARD]
    else:
        chosen = [view_for(v.get("reference_id"), v.get("view")) for v in views]

    if add and len(chosen) > 1:  # views of one sheet share the scale: the median is safer than each alone
        ks = np.array([v.k for v in chosen])
        med = float(np.median(ks))
        for v in chosen:
            if abs(v.k / med - 1) < 0.06:
                v.shift(whole, rng, med)
    if add:
        rid = region_reference or next((v.rid for v in chosen if v.view == "front"), None) or \
            next((r["id"] for r in refs.values() if r.get("view") == "front"), None)
        if rid is None:
            raise ToolError("region_box needs region_reference (a view reference that shows the part)")
        rv = next((v for v in chosen if v.rid == rid), None) or view_for(rid)
        _check_box(rv, [float(x) for x in region_box])
        info["region_from"] = {"reference": rid, "view": rv.view, "box": [float(x) for x in region_box]}
        info["views"] = [{"reference": v.rid, "view": v.view, "body_iou": round(v.body_iou, 3)} for v in chosen]
        _add_part(body, new, bv, others, chosen or [rv], rv, [float(x) for x in region_box], detail_view, cut,
                  info, warnings, rng)
        _finish(body, new, join, info)
        info["warnings"] = warnings
        info["seconds"] = round(time.time() - t_start, 1)
        return info

    # 1) region of the coarse model
    if region_parts:
        from .part_regions import part_mask
        faces = part_mask(body, region_parts)
        inreg = np.zeros(len(bv), bool)
        polys = body.data.polygons
        for i in np.where(faces)[0]:
            inreg[list(polys[int(i)].vertices)] = True
        info["region_from"] = {"parts": list(region_parts)}
    elif region_box:
        rid = region_reference or next((v.rid for v in chosen if v.view == "front"), None) or \
            next((r["id"] for r in refs.values() if r.get("view") == "front"), None)
        if rid is None:
            raise ToolError("region_box needs region_reference (the image the model was generated from)")
        rv = next((v for v in chosen if v.rid == rid), None) or view_for(rid)
        _check_box(rv, [float(x) for x in region_box])
        x0, y0, x1, y1 = map(float, region_box)
        pix = rv(bv)
        inreg = (pix[:, 0] >= x0) & (pix[:, 0] <= x1) & (pix[:, 1] >= y0) & (pix[:, 1] <= y1)
        info["region_from"] = {"reference": rid, "view": rv.view, "box": [x0, y0, x1, y1]}
    else:
        raise ToolError("Give region_box (+ region_reference) or region_parts")
    if inreg.sum() < 50:
        raise ToolError(f"The region holds only {int(inreg.sum())} points of {body.name}: check the box "
                        "(pixels of that reference image) or the part names")
    preg = bv[inreg]
    info["views"] = [{"reference": v.rid, "view": v.view, "body_iou": round(v.body_iou, 3)} for v in chosen]

    # 2) measure
    qv = _world(new)
    _, fp, ext_p = _frame(preg)
    _, fq, ext_q = _frame(qv)
    info["region_points"] = int(inreg.sum())
    info["region_extent_m"] = r3(ext_p, 3)
    p = preg[rng.choice(len(preg), min(800, len(preg)), replace=False)]
    q = qv[rng.choice(len(qv), min(800, len(qv)), replace=False)]

    # 3) align: every axis assignment, coarse pass for all, fine pass for the best
    s0 = float(np.sqrt(((p - p.mean(0)) ** 2).sum(1).mean() / ((q - q.mean(0)) ** 2).sum(1).mean()))
    cands = []
    for perm in itertools.permutations(range(3)):
        for sg in itertools.product([1, -1], repeat=3):
            m = np.zeros((3, 3))
            for r, (c, g) in enumerate(zip(perm, sg)):
                m[r, c] = g
            if np.linalg.det(m) < 0:
                continue
            rot0 = fp.T @ m @ fq
            t0 = p.mean(0) - s0 * rot0 @ q.mean(0)
            s, rot, t, err = _icp(q, p, s0, rot0, t0, 0.5 * s0, 2.0 * s0, iters=8)
            cands.append({"s": s, "R": rot, "t": t, "err": err})
    # 4) facing of the detail image
    if detail_view:
        mw3 = np.array(new.matrix_world)[:3, :3]
        f0 = mw3 @ np.array([0, -1.0, 0])
        f0 /= np.linalg.norm(f0)
        cam = np.array(DETAIL[detail_view], float)
        for c in cands:
            c["facing"] = float((c["R"] @ f0) @ cam)
        kept = [c for c in cands if c["facing"] > 0.5]
        if not kept:
            warnings.append(f"No placement shows the part's generated side toward {detail_view}; facing ignored")
        cands = kept or cands
    cands.sort(key=lambda c: c["err"])
    fine = []
    for c in cands[:6]:
        s, rot, t, err = _icp(q, p, c["s"], c["R"], c["t"], 0.5 * s0, 2.0 * s0, iters=25)
        fine.append(dict(c, s=s, R=rot, t=t, err=err))
    fine.sort(key=lambda c: c["err"])

    # 5) silhouettes decide among the best and set the scale (the box may also hold neighbours)
    if chosen:
        rest = np.vstack([bv[~inreg]] + others)
        rest = rest[rng.choice(len(rest), min(len(rest), 60000), replace=False)]
        wins, rest_pix = [], []
        for v in chosen:
            reg = v(preg)
            w = reg.max(0) - reg.min(0)
            lo = np.maximum(0, (reg.min(0) - w * 0.6).astype(int))
            hi = np.minimum((reg.max(0) + w * 0.6).astype(int), [v.mask.shape[1], v.mask.shape[0]])
            wins.append((int(lo[0]), int(lo[1]), int(hi[0]), int(hi[1])))
            rp = v(rest)
            rest_pix.append(rp[(rp[:, 0] >= lo[0] - 2) & (rp[:, 0] <= hi[0] + 2) & (rp[:, 1] >= lo[1] - 2) & (rp[:, 1] <= hi[1] + 2)])
        qs = qv[rng.choice(len(qv), min(8000, len(qv)), replace=False)]
        trials = []
        for c in fine[:3]:
            for f in (0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1.0, 1.05, 1.1):
                s1 = c["s"] * f
                t1 = c["t"] + (1 - f) * c["s"] * c["R"] @ q.mean(0)
                s, rot, t, err = _icp(q, p, s1, c["R"], t1, s1, s1, iters=5, fixed=True)
                qt = s * qs @ rot.T + t
                sil = []
                for v, win, rp in zip(chosen, wins, rest_pix):
                    x0, y0, x1, y1 = win
                    sil.append(_iou(_splat(np.vstack([rp, v(qt)]), win), v.mask[y0:y1, x0:x1]))
                trials.append(dict(c, s=s, R=rot, t=t, err=err, sil=sil, score=float(np.mean(sil)) - 5.0 * err))
        trials.sort(key=lambda c: -c["score"])
        best = trials[0]
        for v, val in zip(chosen, best["sil"]):
            if val < 0.6:
                warnings.append(f"{v.rid} ({v.view}) matches poorly (IoU {val:.2f}): the detail image may show "
                                "another pose, or the box is off")
    else:
        best = dict(fine[0], sil=[])
        warnings.append("No reference views: placed by shape only; size and front/back are less certain")
    info["fit"] = {"error_mm": round(best["err"] * 1000, 1), "scale": round(best["s"], 3),
                   "silhouette_iou": {v.rid: round(x, 3) for v, x in zip(chosen, best["sil"])}}
    if "facing" in best:
        info["fit"]["facing"] = round(best["facing"], 2)

    # apply: the part keeps its own object, now where the coarse region was
    mw = np.eye(4)
    mw[:3, :3] = best["s"] * best["R"]
    mw[:3, 3] = best["t"]
    new.data.transform(Matrix(mw.tolist()) @ new.matrix_world)
    new.matrix_world = Matrix.Identity(4)
    new.data.update()
    placed = _world(new)
    _, _, ext_n = _frame(placed)
    size = max(ext_n)
    info["part_extent_m"] = r3(ext_n, 3)

    # 6) cut the coarse version away
    if cut:
        tol = 0.1 * size
        ovl = float(overlap) if overlap is not None else 0.07 * size
        bm = bmesh.new()
        bm.from_mesh(new.data)
        part_tree = BVHTree.FromBMesh(bm)
        bm.free()
        lo, hi = placed.min(0) - tol * 2, placed.max(0) + tol * 2
        cand = np.where(np.all((bv >= lo) & (bv <= hi), axis=1))[0]
        near = np.full(len(bv), 9.0)
        inside = np.zeros(len(bv), bool)
        for i in cand:
            loc, nrm, _, d = part_tree.find_nearest(Vector(bv[i]), tol * 3)
            if loc is not None:
                near[i] = d
                inside[i] = (Vector(bv[i]) - loc).dot(nrm) < 0
        att = bv[(near < tol) & ~inreg]
        if len(att) >= 10:
            a = att.mean(0)
            n = placed.mean(0) - a
            n /= np.linalg.norm(n)
            kill = ((bv - a) @ n > 0) & (inside | ((near < tol) & inreg))
            # trim the part at the attachment, keeping an overlap that hides inside the model
            bm = bmesh.new()
            bm.from_mesh(new.data)
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:],
                                   plane_co=Vector(a - n * ovl), plane_no=Vector(n), clear_inner=True)
            bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
            bm.to_mesh(new.data)
            bm.free()
            new.data.update()
            info["attachment"] = {"point": r3(a, 3), "axis_into_part": r3(n, 2), "overlap_m": round(ovl, 3)}
            new["chisel_attach_point"] = [float(x) for x in a]  # part_merge finds the seam with these
            new["chisel_attach_axis"] = [float(x) for x in n]
        else:  # free-standing part: nothing continues outside the region
            kill = inreg & (inside | (near < tol))
            info["attachment"] = None
        bm = bmesh.new()
        bm.from_mesh(body.data)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.where(kill)[0]], context="VERTS")
        loose = _islands_drop(bm)
        bm.to_mesh(body.data)
        bm.free()
        body.data.update()
        info["coarse_removed"] = int(kill.sum()) + loose

    # collisions: part inside the model outside the region (runs into something else)
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.transform(body.matrix_world)
    body_tree = BVHTree.FromBMesh(bm)
    bm.free()
    placed = _world(new)
    sub = placed[rng.choice(len(placed), min(3000, len(placed)), replace=False)]
    if info.get("attachment"):  # the overlap into the model at the attachment is intended
        a_pt, a_n = np.array(info["attachment"]["point"]), np.array(info["attachment"]["axis_into_part"])
        sub = sub[(sub - a_pt) @ (a_n / np.linalg.norm(a_n)) > 0.1 * size]
    reg_tree_pts = preg
    _, d_reg = _nn(sub, reg_tree_pts[rng.choice(len(reg_tree_pts), min(3000, len(reg_tree_pts)), replace=False)])
    clash = 0
    for pt, dr in zip(sub, d_reg):  # inside the model, but not where the coarse part was
        if dr < 0.1 * size:
            continue
        loc, nrm, _, d = body_tree.find_nearest(Vector(pt))
        if loc is not None and (Vector(pt) - loc).dot(nrm) < 0 and d > 0.003:
            clash += 1
    info["clash_percent"] = round(100.0 * clash / max(1, len(sub)), 1)
    if clash / max(1, len(sub)) > 0.03:
        warnings.append(f"{info['clash_percent']} % of the part is inside the model outside the region "
                        "(runs into a neighbour)")

    _finish(body, new, join, info)
    info["warnings"] = warnings
    info["seconds"] = round(time.time() - t_start, 1)
    return info


def _finish(body, new, join, info):
    if join:
        new.data.transform(body.matrix_world.inverted())
        bm = bmesh.new()
        bm.from_mesh(body.data)
        bm.from_mesh(new.data)
        bm.to_mesh(body.data)
        bm.free()
        body.data.update()
        bpy.data.objects.remove(new)
        info["joined"] = True
    else:
        new["chisel_on"] = body.name  # sits in the model on purpose: check_overlaps skips the pair
        for col in body.users_collection:  # same group as the model
            if new.name not in col.objects:
                col.objects.link(new)
        for col in list(new.users_collection):
            if col not in body.users_collection:
                col.objects.unlink(new)


def _check_box(rv, box):
    h, w = rv.mask.shape
    x0, y0, x1, y1 = box
    if x1 <= x0 or y1 <= y0 or x0 < -2 or y0 < -2 or x1 > w + 2 or y1 > h + 2:
        raise ToolError(f"region_box {list(box)} does not fit reference {rv.rid}, which is stored at {w} x {h} px: "
                        "give pixels of the stored image (reference_get), not of the original file")


def _rot(ax, ay, az):
    cx, sx, cy, sy, cz, sz = np.cos(ax), np.sin(ax), np.cos(ay), np.sin(ay), np.cos(az), np.sin(az)
    rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return rz @ ry @ rx


def _add_part(body, new, bv, others, chosen, rv, box, detail_view, cut, info, warnings, rng):
    """put a separately generated part ON the model (helmet, backpack, holster, mirror, handle ...).
    The views show the model WITH the part; the model itself does not have it. Search over 24 axis
    assignments and the depth (the box only fixes width and height), then refine position, size and tilt so
    that model + part match the figure silhouettes in every view, the part touches the model without sinking
    in, and it sits on the side the detail image was taken from."""
    qv = _world(new)
    qc = qv.mean(0)
    q = qv - qc
    qs = q[rng.choice(len(q), min(4000, len(q)), replace=False)]
    qpen = q[rng.choice(len(q), min(300, len(q)), replace=False)]
    x0, y0, x1, y1 = box
    ua, ez = rv.axis(), np.array([0.0, 0.0, 1.0])
    cam = np.array(TOWARD[rv.view], float)
    u0, z1 = rv.unproject(x0, y0)
    u1, z0 = rv.unproject(x1, y1)
    uc, zc, wu, hz = (u0 + u1) / 2, (z0 + z1) / 2, abs(u1 - u0), abs(z1 - z0)
    size_est = max(wu, hz)
    pix = rv(bv)
    mx, my = 0.1 * (x1 - x0), 0.1 * (y1 - y0)
    sel = (pix[:, 0] >= x0 - mx) & (pix[:, 0] <= x1 + mx) & (pix[:, 1] >= y0 - my) & (pix[:, 1] <= y1 + my)
    near = bv[sel] if sel.sum() >= 20 else bv
    dn = near @ cam
    dmin, dmax = float(dn.min()), float(dn.max())
    near_c = near.mean(0)

    # fixed windows per view: the projected search space
    corners = np.array([ua * u + ez * z + cam * d for u in (u0 - 0.5 * wu, u1 + 0.5 * wu)
                        for z in (z0 - 0.5 * hz, z1 + 0.5 * hz) for d in (dmin - 0.5 * size_est, dmax + 0.5 * size_est)])
    rest = np.vstack([bv] + others)
    rest = rest[rng.choice(len(rest), min(len(rest), 80000), replace=False)]
    wins, rest_pix = [], []
    for v in chosen:
        c = v(corners)
        lo = np.maximum(0, c.min(0).astype(int))
        hi = np.minimum(c.max(0).astype(int) + 1, [v.mask.shape[1], v.mask.shape[0]])
        wins.append((int(lo[0]), int(lo[1]), int(hi[0]), int(hi[1])))
        rp = v(rest)
        rest_pix.append(rp[(rp[:, 0] >= lo[0] - 2) & (rp[:, 0] <= hi[0] + 2) & (rp[:, 1] >= lo[1] - 2) & (rp[:, 1] <= hi[1] + 2)])

    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.transform(body.matrix_world)
    body_tree = BVHTree.FromBMesh(bm)
    bm.free()
    look = np.array(DETAIL[detail_view], float) if detail_view else None
    margin = 0.15 * float(np.ptp(near @ look)) if detail_view else 0.0

    L = np.outer(look, look) if look is not None else np.zeros((3, 3))

    def xf(pts, R, s, sd, t):
        """rotate, scale, then stretch along the detail camera (one photo cannot show the depth)"""
        return (s * pts @ R.T) @ (np.eye(3) + (sd - 1.0) * L).T + t

    def contact(R, s, sd, t):
        inside, dmin_out = 0, 9.0
        for p in xf(qpen, R, s, sd, t):
            loc, nrm, _, d = body_tree.find_nearest(Vector(p))
            if loc is None:
                continue
            if (Vector(p) - loc).dot(nrm) < 0:
                inside += 1
            else:
                dmin_out = min(dmin_out, d)
        return inside / len(qpen), (0.0 if inside else dmin_out)

    def score(R, s, sd, t, full=False):
        pts = xf(qs, R, s, sd, t)
        sil, out = [], []
        for v, win, rp in zip(chosen, wins, rest_pix):
            a, b, c, d = win
            m = v.mask[b:d, a:c]
            own = _splat(v(pts), win)
            sil.append(_iou(own | _splat(rp, win), m))
            out.append(float((own & ~m).sum() / max(1, own.sum())))
        ins, gap = contact(R, s, sd, t)
        pr = rv(pts)  # the part stays in its box on the image that shows it
        bx, by = 0.15 * (x1 - x0), 0.15 * (y1 - y0)
        off_box = float(np.mean((pr[:, 0] < x0 - bx) | (pr[:, 0] > x1 + bx) | (pr[:, 1] < y0 - by) | (pr[:, 1] > y1 + by)))
        size = s * float(np.ptp(qs, axis=0).max())
        pen = 0.3 * ins + 1.0 * max(0.0, gap - 0.02 * size) / max(size, 1e-6) + 1.0 * float(np.mean(out)) + 1.0 * off_box
        if look is not None:
            pen += max(0.0, -((t - near_c) @ look) - margin) / max(size_est, 1e-6)
        total = float(np.mean(sil)) - pen
        return (total, sil, ins, gap) if full else total

    mw3 = np.array(new.matrix_world)[:3, :3]
    f0 = mw3 @ np.array([0, -1.0, 0])
    f0 /= np.linalg.norm(f0)
    cands = []
    for perm in itertools.permutations(range(3)):
        for sg in itertools.product([1, -1], repeat=3):
            R = np.zeros((3, 3))
            for r, (c, g) in enumerate(zip(perm, sg)):
                R[r, c] = g
            if np.linalg.det(R) < 0:
                continue
            if look is not None and (R @ f0) @ look <= 0.5:
                continue
            pr = _uv(qs @ R.T, rv.view, rv.mirror)
            pw, ph = np.ptp(pr[:, 0]), np.ptp(pr[:, 1])
            s = float(np.sqrt(wu * hz / max(pw * ph, 1e-12)))
            ou = (pr[:, 0].max() + pr[:, 0].min()) / 2 * s
            oz = (pr[:, 1].max() + pr[:, 1].min()) / 2 * s
            for d in np.linspace(dmin - 0.3 * size_est, dmax + 0.3 * size_est, 9):
                t = ua * (uc - ou) + ez * (zc - oz) + cam * d
                for sd in ((0.3, 0.6, 1.0) if look is not None else (1.0,)):
                    cands.append({"R": R, "s": s, "sd": sd, "t": t, "score": score(R, s, sd, t)})
    if not cands:
        raise ToolError("No orientation shows the part's generated side toward detail_view")
    cands.sort(key=lambda c: -c["score"])
    picked = []
    for c in cands:  # best depth per orientation, six orientations
        if all(np.abs(c["R"] - p["R"]).sum() > 1e-6 for p in picked):
            picked.append(c)
        if len(picked) == 6:
            break

    best = None
    for c in picked:
        R0, s, t, sd = c["R"], c["s"], c["t"].copy(), c["sd"]
        ang = np.zeros(3)
        cur = c["score"]
        dt, dl, da = 0.15 * size_est, 0.1, np.radians(10)
        n_par = 8 if look is not None else 7
        for _ in range(5):
            improved = True
            while improved:
                improved = False
                for i in range(n_par):
                    for sgn in (1, -1):
                        t2, s2, a2, sd2 = t.copy(), s, ang.copy(), sd
                        if i < 3:
                            t2[i] += sgn * dt
                        elif i == 3:
                            s2 = s * np.exp(sgn * dl)
                        elif i < 7:
                            a2[i - 4] += sgn * da
                        else:
                            sd2 = float(np.clip(sd * np.exp(sgn * 3 * dl), 0.15, 1.5))
                        val = score(_rot(*a2) @ R0, s2, sd2, t2)
                        if val > cur + 1e-4:
                            t, s, ang, sd, cur, improved = t2, s2, a2, sd2, val, True
            dt, dl, da = dt / 2, dl / 2, da / 2
        if best is None or cur > best["score"]:
            best = {"R": _rot(*ang) @ R0, "s": s, "sd": sd, "t": t, "score": cur}

    total, sil, ins, gap = score(best["R"], best["s"], best["sd"], best["t"], full=True)
    A = (np.eye(3) + (best["sd"] - 1.0) * L) @ (best["s"] * best["R"])
    M = np.eye(4)
    M[:3, :3] = A
    M[:3, 3] = best["t"] - A @ qc
    new.data.transform(Matrix(M.tolist()) @ new.matrix_world)
    new.matrix_world = Matrix.Identity(4)
    new.data.update()
    placed = _world(new)
    _, _, ext_n = _frame(placed)
    size = max(ext_n)
    info["part_extent_m"] = r3(ext_n, 3)

    # how much of what the figure shows beyond the model does the part fill, and does it stay inside the figure
    pts = placed[rng.choice(len(placed), min(8000, len(placed)), replace=False)]
    cover, inside_fig = {}, {}
    for v, win, rp in zip(chosen, wins, rest_pix):
        a, b, c, d = win
        m = v.mask[b:d, a:c]
        own = _splat(v(pts), win)
        extra = m & ~_splat(rp, win)
        cover[v.rid] = round(float((own & extra).sum() / max(1, extra.sum())), 3)
        inside_fig[v.rid] = round(float((own & m).sum() / max(1, own.sum())), 3)
        if inside_fig[v.rid] < 0.85:
            warnings.append(f"{v.rid} ({v.view}): {round(100 * (1 - inside_fig[v.rid]))} % of the part lies outside "
                            "the figure: wrong box, pose or orientation")
    info["fit"] = {"scale": round(best["s"], 3), "depth_scale": round(best["sd"], 2), "silhouette_iou": {v.rid: round(x, 3) for v, x in zip(chosen, sil)},
                   "part_inside_figure": inside_fig, "figure_extra_covered": cover,
                   "embedded_percent": round(100 * ins, 1), "gap_mm": round(1000 * gap, 1)}
    if gap > 0.03 * size:
        warnings.append(f"The part floats {round(1000 * gap)} mm away from {body.name}")
    if ins > 0.35:
        warnings.append(f"{round(100 * ins)} % of the part is inside {body.name}")

    if cut:  # hide what the part covers: model vertices inside the part
        bm = bmesh.new()
        bm.from_mesh(new.data)
        part_tree = BVHTree.FromBMesh(bm)
        bm.free()
        lo, hi = placed.min(0), placed.max(0)
        kill = np.zeros(len(bv), bool)
        for i in np.where(np.all((bv >= lo) & (bv <= hi), axis=1))[0]:
            loc, nrm, _, d = part_tree.find_nearest(Vector(bv[i]))
            if loc is not None and (Vector(bv[i]) - loc).dot(nrm) < -0.002:
                kill[i] = True
        bm = bmesh.new()
        bm.from_mesh(body.data)
        bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.where(kill)[0]], context="VERTS")
        loose = _islands_drop(bm)
        bm.to_mesh(body.data)
        bm.free()
        body.data.update()
        info["covered_removed"] = int(kill.sum()) + loose
    info["attachment"] = None
