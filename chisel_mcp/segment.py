# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Interface for an AI agent to mark the parts of a model: the agent (any MCP client with image input) looks at
plain views of the model and names boxes; the boxes are projected back onto the faces and stored as the
person's paint layers, so the viewer shows them and the person can correct them. Chisel itself runs no image
model for this; marking is the person's job in the viewer, this is the door for an agent that wants to help.

segment_view   one view as an image (shaded surface, plus a face index per pixel kept on the server)
segment_apply  boxes [{view, label, box}] -> face votes -> labels; faces no view saw take their neighbours'
"""

import base64
import math
import time

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from .blender_ops import ToolError, ensure_object_mode, get_object

# camera looks along `forward`; image right = forward x up. "left" = from -X (the figure's right side for a
# model facing -Y), "side" = from +X, like the rest of Chisel.
VIEWS = {"front": (0, 1, 0), "back": (0, -1, 0), "side": (-1, 0, 0), "left": (1, 0, 0), "top": (0, 0, -1)}
_maps = {}  # object name -> {"faces": n_polygons, view: (face index per pixel (H, W), -1 = background)}


def _world_tris(obj):

    mw = obj.matrix_world
    me = obj.data
    verts = [mw @ v.co for v in me.vertices]
    polys = [tuple(p.vertices) for p in me.polygons]
    return verts, polys


def segment_view(project, object, view="front", size=448, zoom=None, kind=None, part=None):
    """Render one plain view and keep which face each pixel shows. Returns the image. zoom = a box
    [x0, y0, x1, y1] in pixels of the earlier image of this view: that piece again, larger (small parts).
    part = frame the view on this existing part (for refining it with segment_apply within=part)."""
    ensure_object_mode()
    obj = get_object(object, mesh=True)
    base = view.split("~")[0]
    if base not in VIEWS:
        raise ToolError(f"view must be one of {', '.join(VIEWS)}")
    size = int(max(128, min(int(size), 1024)))
    if part and zoom is None:  # the part's own pixels in the plain view give the frame
        from . import marking
        labels, names, _ = marking.load(obj)
        if part not in names:
            raise ToolError(f"No part '{part}' (parts: {', '.join(names) or 'none'})")
        if (_maps.get(obj.name) or {}).get("faces") != len(obj.data.polygons) or base not in _maps.get(obj.name, {}):
            segment_view(project, object, base, size)
        fm = _maps[obj.name][base]
        hit = (fm >= 0) & (labels[np.clip(fm, 0, None)] == names.index(part))
        if not hit.any():
            raise ToolError(f"The part '{part}' is not visible from {base}")
        ys, xs = np.nonzero(hit)
        pad = 0.12 * max(xs.max() - xs.min(), ys.max() - ys.min()) + 2
        info, image = segment_view(project, object, base, size,
                                   zoom=[xs.min() - pad, ys.min() - pad, xs.max() + pad, ys.max() + pad], kind=kind)
        info["framed_part"] = part
        return info, image
    t0 = time.time()
    frame = (_maps.get(obj.name) or {}).get("frame:" + view)
    if zoom is not None:
        if frame is None:
            raise ToolError(f"Make the {view} view first; zoom is a box on that image")
        cx0, cy0, sp0, s0 = frame
        x0, y0, x1, y1 = [float(v) for v in zoom][:4]
        x0, x1 = sorted((x0, x1))
        y0, y1 = sorted((y0, y1))
        cx = cx0 + sp0 * (((x0 + x1) / 2) / s0 - 0.5)
        cy = cy0 + sp0 * (0.5 - ((y0 + y1) / 2) / s0)
        span_z = sp0 * max(x1 - x0, y1 - y0, 8) / s0 * 1.1
        k = 1 + sum(1 for key in (_maps.get(obj.name) or {}) if key.startswith(base + "~") and ":" not in key)
        view = f"{base}~{k}"
    verts, polys = _world_tris(obj)
    bvh = BVHTree.FromPolygons(verts, polys)
    P = np.array([v[:] for v in verts])
    f = np.array(VIEWS[base], float)
    up = np.array([0, 1.0, 0]) if base == "top" else np.array([0, 0, 1.0])
    right = np.cross(f, up)
    right /= np.linalg.norm(right)
    up = np.cross(right, f)
    x, y = P @ right, P @ up
    if zoom is None:
        cx, cy = (x.min() + x.max()) / 2, (y.min() + y.max()) / 2
        span = max(x.max() - x.min(), y.max() - y.min()) * 1.06
    else:
        span = span_z
    depth = P @ f
    start = depth.min() - 1.0
    face = np.full((size, size), -1, dtype=np.int32)
    shade = np.zeros((size, size), dtype=np.float32)
    light = -f + 0.6 * up + 0.35 * right
    light /= np.linalg.norm(light)
    fv = Vector(f)
    for r in range(size):  # row 0 = top of the image
        py = cy + span * (0.5 - (r + 0.5) / size)
        for c in range(size):
            px = cx + span * ((c + 0.5) / size - 0.5)
            o = Vector(right * px + up * py + f * start)
            hit, nrm, idx, _ = bvh.ray_cast(o, fv)
            if hit is not None:
                face[r, c] = idx
                shade[r, c] = abs(float(np.dot(nrm[:], light)))
    _maps.setdefault(obj.name, {})["faces"] = len(polys)
    _maps[obj.name][view] = face
    _maps[obj.name]["frame:" + view] = (cx, cy, span, size)
    # plain gray model on white: easy for small image models
    img = np.ones((size, size, 4), dtype=np.float32)
    g = 0.25 + 0.65 * shade
    img[face >= 0, 0] = g[face >= 0]
    img[face >= 0, 1] = g[face >= 0]
    img[face >= 0, 2] = g[face >= 0]
    folder = project.renders_dir
    folder.mkdir(exist_ok=True)
    path = folder / f"segment_{obj.name}_{view}.png"
    im = bpy.data.images.new("_chisel_segment", size, size, alpha=True)
    try:
        im.pixels.foreach_set(img[::-1].ravel())
        im.filepath_raw = str(path)
        im.file_format = "PNG"
        im.save()
    finally:
        bpy.data.images.remove(im)
    data = path.read_bytes()
    seen = int((face >= 0).sum())
    from .segment_guides import guide_text
    return ({"object": obj.name, "view": view, "size": size, "path": str(path), "pixels_on_model": seen,
             "guide": guide_text(kind),
             "seconds": round(time.time() - t0, 1),
             "next": f"Look at the image and call segment_apply with boxes [{{view: '{view}', label, box: [x0, y0, x1, "
                     "y1]}] in pixels of this image (origin top left). L/R are the model's own sides: in the front "
                     "view its left is on the image's right. Small parts (hands, feet, buttons): segment_view again "
                     f"with view '{view}' and zoom = a box on this image."},
            base64.b64encode(data).decode("ascii"))


_PAIRS = (("_L", "_R"), (".L", ".R"), ("_left", "_right"), ("left_", "right_"), ("Left", "Right"))


def _mirror(label):
    for a, b in _PAIRS:
        if label.endswith(a) or label.startswith(a):
            return label.replace(a, b, 1)
        if label.endswith(b) or label.startswith(b):
            return label.replace(b, a, 1)
    return None


def _box_faces(face, box, coords):
    h, w = face.shape
    x0, y0, x1, y1 = [float(v) for v in box][:4]
    k = {"unit": 1.0, "permille": 1000.0}.get(coords)
    if k:
        x0, x1, y0, y1 = x0 / k * w, x1 / k * w, y0 / k * h, y1 / k * h
    c0, c1 = int(max(0, min(x0, x1))), int(min(w, max(x0, x1)))
    r0, r1 = int(max(0, min(y0, y1))), int(min(h, max(y0, y1)))
    sub = face[r0:r1, c0:c1]
    return sub[sub >= 0]


def _fix_sides(obj, maps, regions, coords):
    """Small image models often mix up left and right in back views. A left/right pair must land on the same
    side of the model in every view: a view whose pairs sit the other way round than in the first view
    gets its sides swapped."""
    me = obj.data
    c = np.empty(len(me.polygons) * 3)
    me.polygons.foreach_get("center", c)
    c = c.reshape(-1, 3)
    cent = {}
    for r in regions:
        face = maps.get(r.get("view"))
        if face is None or len(r.get("box") or []) != 4:
            continue
        ids = _box_faces(face, r["box"], coords)
        if len(ids):
            cent.setdefault(r["view"].split("~")[0], {}).setdefault(str(r["label"]).strip(), []).append(c[ids].mean(0))
    cent = {v: {k: np.mean(p, axis=0) for k, p in d.items()} for v, d in cent.items()}
    views = [r["view"].split("~")[0] for r in regions if r.get("view")]
    ref = next(iter(dict.fromkeys(views)), None)
    if ref is None or ref not in cent:
        return regions, []
    swap = []
    for v, d in cent.items():
        if v == ref:
            continue
        agree = disagree = 0
        for lab, p in d.items():
            m = _mirror(lab)
            if not m or lab not in cent[ref] or m not in cent[ref]:
                continue
            if np.linalg.norm(p - cent[ref][m]) < np.linalg.norm(p - cent[ref][lab]):
                disagree += 1
            else:
                agree += 1
        if disagree > agree:
            swap.append(v)
    if not swap:
        return regions, []
    out = []
    for r in regions:
        if r.get("view", "").split("~")[0] in swap and _mirror(str(r.get("label", "")).strip()):
            r = dict(r, label=_mirror(str(r["label"]).strip()))
        out.append(r)
    return out, swap


def _snap(obj, labels, adjacency, band=0.05, crease=30.0):
    """Move part borders onto creases (armpit, groin, wrist fold): faces far from any border keep their part,
    the rest is regrown from them over the surface, and crossing a concave fold costs a lot, so the fronts
    meet in the fold. band = share of the model size around the borders that may change."""
    import heapq

    from mathutils.kdtree import KDTree

    me = obj.data
    n = len(labels)
    c = np.empty(n * 3)
    me.polygons.foreach_get("center", c)
    c = c.reshape(-1, 3)
    nr = np.empty(n * 3)
    me.polygons.foreach_get("normal", nr)
    nr = nr.reshape(-1, 3)
    indptr, nb = adjacency
    rows = np.repeat(np.arange(n), np.diff(indptr))
    border = np.unique(rows[labels[rows] != labels[nb]])
    if not len(border):
        return labels, 0
    size = float(np.linalg.norm(c.max(0) - c.min(0)))
    kd = KDTree(len(border))
    for i, f in enumerate(border):
        kd.insert(c[f], i)
    kd.balance()
    reach = band * size
    dist_b = np.fromiter((kd.find(p)[2] for p in c), dtype=np.float64, count=n)
    # every part keeps its core, also thin ones (an arm lies wholly within reach of its borders)
    near = np.zeros(n, dtype=bool)
    own = {}  # each part's own band: a small part (eye) may not grow as far as a big neighbour's band
    for lab in np.unique(labels):
        sel = labels == lab
        own[int(lab)] = min(reach, 0.5 * float(dist_b[sel].max()))
        near[sel] = dist_b[sel] <= own[int(lab)]
    # edge cost: distance, times a lot when the fold between the two faces is concave
    d = c[nb] - c[rows]
    ln = np.linalg.norm(d, axis=1) + 1e-12
    concave = np.clip((d * nr[rows]).sum(1) / ln, 0, 1)
    cost = ln * (1.0 + crease * concave)
    new = np.where(near, -1, labels)
    dist = np.full(n, np.inf)
    heap = []
    for f in np.flatnonzero(~near):
        s, e = indptr[f], indptr[f + 1]
        if near[nb[s:e]].any():
            dist[f] = 0.0
            heap.append((0.0, int(f)))
    heapq.heapify(heap)
    while heap:
        df, f = heapq.heappop(heap)
        if df > dist[f]:
            continue
        for k in range(indptr[f], indptr[f + 1]):
            g = nb[k]
            if not near[g]:
                continue
            nd = df + cost[k]
            if nd > 2.0 * own[int(new[f])]:  # from its core a part reaches its old border plus its own band
                continue
            if nd < dist[g]:
                dist[g] = nd
                new[g] = new[f]
                heapq.heappush(heap, (nd, int(g)))
    new = np.where(new < 0, labels, new)
    return new, int((new != labels).sum())


def segment_apply(project, object, regions, coords="pixels", replace=True, smooth=2, snap=True, within=None):
    """Boxes named by an image model -> paint layers on the faces (the person can correct them)."""
    from . import marking
    from .part_regions import _face_adjacency, _smooth_labels

    ensure_object_mode()
    obj = get_object(object, mesh=True)
    maps = _maps.get(obj.name)
    n = len(obj.data.polygons)
    if not maps or maps.get("faces") != n:
        raise ToolError("Call segment_view for this object first (the mesh changed or no view was made)")
    names = []
    for r in regions:
        lab = str(r.get("label") or "").strip()[:40]
        if not lab:
            raise ToolError("every region needs a label")
        if lab not in names:
            names.append(lab)
    votes = np.zeros((n, len(names)), dtype=np.float64)
    used = []
    regions, swapped = _fix_sides(obj, maps, regions, coords)
    for r in regions:
        view = r.get("view")
        face = maps.get(view)
        if face is None:
            raise ToolError(f"No segment_view for view '{view}' yet")
        h, w = face.shape
        box = [float(v) for v in (r.get("box") or [])][:4]
        if len(box) != 4:
            raise ToolError("box must be [x0, y0, x1, y1]")
        x0, y0, x1, y1 = box
        k = {"pixels": None, "unit": 1.0, "permille": 1000.0}.get(coords, None)
        if coords not in ("pixels", "unit", "permille"):
            raise ToolError("coords must be pixels, unit (0..1) or permille (0..1000, as Qwen models answer)")
        if k:
            x0, x1, y0, y1 = x0 / k * w, x1 / k * w, y0 / k * h, y1 / k * h
        c0, c1 = int(max(0, min(x0, x1))), int(min(w, max(x0, x1)))
        r0, r1 = int(max(0, min(y0, y1))), int(min(h, max(y0, y1)))
        sub = face[r0:r1, c0:c1]
        ids = sub[sub >= 0]
        if not len(ids):
            continue
        # small boxes are specific (a hand inside the arm's box): weight pixels by 1 / box area
        np.add.at(votes[:, names.index(str(r["label"]).strip()[:40])], ids, 1.0 / max(1, sub.size))
        used.append({"view": view, "label": r["label"], "faces_hit": int(len(np.unique(ids)))})
    old_labels, old_names, old_colors = marking.load(obj)
    zone = None
    if within:  # refine one existing part into sub-parts (head -> face, eyes, nose ...); the rest stays
        if within not in old_names:
            raise ToolError(f"No part '{within}' to refine (parts: {', '.join(old_names) or 'none'})")
        zone = old_labels == old_names.index(within)
        votes[~zone] = 0.0
    labels = np.where(votes.max(1) > 0, votes.argmax(1), -1)
    if zone is not None:
        if not (labels[zone] >= 0).any():
            raise ToolError(f"No box hit the part '{within}'")
        OUT = len(names)  # everything outside is one fixed label while growing and snapping
        labels = np.where(zone, labels, OUT)
    # faces no view saw (between the legs, under the arms): take the label of the nearest labelled neighbours
    indptr, nb = _face_adjacency(obj.data)
    frontier = np.flatnonzero(labels >= 0)
    grow = 0
    while True:
        lens = indptr[frontier + 1] - indptr[frontier]
        if not lens.sum():
            break
        idx = np.repeat(indptr[frontier] - np.cumsum(lens) + lens, lens) + np.arange(lens.sum())
        src, cand = np.repeat(frontier, lens), nb[idx]
        keep = labels[cand] < 0
        if not keep.any():
            break
        cand, src = cand[keep], src[keep]
        cand, first = np.unique(cand, return_index=True)
        labels[cand] = labels[src[first]]
        frontier = cand
        grow += len(cand)
    snapped = 0
    k = len(names) + (1 if zone is not None else 0)
    if snap and k > 1 and (labels >= 0).all():
        band = 0.05
        if zone is not None:  # the border band scales with the part being refined (an eye is small)
            fcz = np.empty(n * 3); obj.data.polygons.foreach_get("center", fcz); fcz = fcz.reshape(-1, 3)
            band *= float(np.linalg.norm(np.ptp(fcz[zone], axis=0)) / max(1e-9, np.linalg.norm(np.ptp(fcz, axis=0))))
        labels, snapped = _snap(obj, labels, (indptr, nb), band=band)
    if smooth and k > 1:
        lab2 = np.where(labels >= 0, labels, 0)
        lab2 = _smooth_labels(lab2, k, (indptr, nb), passes=int(smooth))
        labels = np.where(labels >= 0, lab2, -1)
    if zone is not None:
        labels = np.where(zone, labels, OUT)
        labels[zone & (labels == OUT)] = -1  # snapped onto the outside: keep the old part there
        all_names, colors = list(old_names), dict(old_colors)
        for nm in names:
            if nm not in all_names:
                all_names.append(nm)
        new_labels = old_labels.copy()
        hit = zone & (labels >= 0) & (labels < OUT)
        new_labels[hit] = np.array([all_names.index(names[i]) for i in labels[hit]], dtype=np.int32)
        replace = None
    if replace is None:
        pass
    elif replace or not old_names:
        all_names, colors = list(names), {}
        new_labels = labels.astype(np.int32)
    else:  # keep the person's layers where the boxes say nothing
        all_names, colors = list(old_names), dict(old_colors)
        for nm in names:
            if nm not in all_names:
                all_names.append(nm)
        new_labels = old_labels.copy()
        hit = labels >= 0
        new_labels[hit] = np.array([all_names.index(names[i]) for i in labels[hit]], dtype=np.int32)
    taken = {str(c).upper() for c in colors.values()}
    free = [c for c in marking.PALETTE if c.upper() not in taken]
    for i, nm in enumerate(all_names):
        if nm in colors:
            continue
        if free:  # new parts (e.g. from `within`) never reuse a colour the object already shows
            colors[nm] = free.pop(0)
        else:  # palette used up: a distinct shade from the golden-angle hue walk
            import colorsys
            h = (0.13 + 0.618034 * (len(colors) + i)) % 1.0
            r, g, b = colorsys.hsv_to_rgb(h, 0.55, 0.9)
            colors[nm] = "#%02X%02X%02X" % (int(r * 255), int(g * 255), int(b * 255))
        taken.add(colors[nm].upper())
    lab, nms, cols = marking._save(obj, new_labels, all_names, colors)
    marking._dirty.add(obj.name)
    return {"object": obj.name, "parts": marking.summary(obj, lab, nms, cols), "boxes_used": used,
            "filled_unseen_faces": grow, "snapped_to_creases": snapped, "sides_swapped_in": swapped,
            "note": "Stored as paint layers: the person sees them in the viewer (Markieren) and can correct them "
                    "with the brush. part_split {parts} cuts a part off."}
