# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Finding the front of a generated object from renders."""

import math
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix

from .render import render_views

def _load_rgba(path, size):
    img = bpy.data.images.load(str(path), check_existing=False)
    try:
        img.scale(size, size)
        px = np.empty(size * size * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        return px.reshape(size, size, 4)[::-1]  # top row first
    finally:
        bpy.data.images.remove(img)


def _crop_box(mask):
    ys, xs = np.nonzero(mask)
    if not len(ys):
        return None
    return ys.min(), ys.max() + 1, xs.min(), xs.max() + 1


def _signature(rgb, mask, size=48):
    """Crop to the object, resample to size x size: color where the object is, NaN elsewhere."""
    box = _crop_box(mask)
    if box is None:
        return None
    y0, y1, x0, x1 = box
    h, w = y1 - y0, x1 - x0
    side = max(h, w)
    cy, cx = (y0 + y1) / 2, (x0 + x1) / 2
    ys = np.clip((cy - side / 2 + (np.arange(size) + 0.5) * side / size).astype(int), 0, rgb.shape[0] - 1)
    xs = np.clip((cx - side / 2 + (np.arange(size) + 0.5) * side / size).astype(int), 0, rgb.shape[1] - 1)
    sub_rgb = rgb[np.ix_(ys, xs)]
    sub_mask = mask[np.ix_(ys, xs)]
    out = np.where(sub_mask[..., None], sub_rgb, np.nan)
    # normalize brightness so lighting differences matter less than the pattern
    vals = out[sub_mask]
    if len(vals):
        out = (out - np.nanmean(vals, axis=0)) / (np.nanstd(vals) + 1e-4)
    return out


def face_front(names, reference_png, work_dir, size=160):
    """Rotate freshly imported objects about Z so the side that matches the generator input faces -Y."""
    objs = [bpy.data.objects[n] for n in names if n in bpy.data.objects]
    if not any(o.type == "MESH" and len(o.data.color_attributes) for o in objs):
        # without colors front and back silhouettes look alike: matching would be a coin toss
        return {"rotated_deg": 0, "skipped": "model has no colors; kept the generator's own orientation",
                "confident": False}
    ref = _load_rgba(reference_png, size)
    ref_rgb = ref[..., :3]
    gray = np.median(np.concatenate([ref_rgb[0], ref_rgb[-1], ref_rgb[:, 0], ref_rgb[:, -1]]), axis=0)
    ref_mask = np.linalg.norm(ref_rgb - gray, axis=-1) > 0.04
    ref_sig = _signature(ref_rgb, ref_mask)
    if ref_sig is None:
        return {"rotated_deg": 0, "reason": "reference has no object"}
    scores = {}
    for view in ("front", "back", "side", "left"):
        out = Path(work_dir) / f"_face_{view}.png"
        render_views([view], size, size, out, style="vertex", objects=[o.name for o in objs])
        img = _load_rgba(out, size)
        rgb = img[..., :3]
        bg = np.median(np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]]), axis=0)
        mask = np.linalg.norm(rgb - bg, axis=-1) > 0.04
        sig = _signature(rgb, mask)
        try:
            out.unlink()
        except OSError:
            pass
        if sig is None:
            continue
        both = ~np.isnan(sig[..., 0]) & ~np.isnan(ref_sig[..., 0])
        overlap = both.sum() / max((~np.isnan(ref_sig[..., 0])).sum(), 1)
        err = float(np.mean((sig[both] - ref_sig[both]) ** 2)) if both.any() else 9.0
        scores[view] = round(err + (1 - overlap) * 2.0, 4)  # color pattern error + silhouette mismatch
    if not scores:
        return {"rotated_deg": 0, "reason": "no renders"}
    best = min(scores, key=scores.get)
    ranked = sorted(scores.values())
    if len(ranked) > 1 and (ranked[1] - ranked[0]) < 0.12 * ranked[0]:
        return {"rotated_deg": 0, "scores": scores, "confident": False,
                "skipped": "no clear match; kept the generator's own orientation"}
    # the camera that matched sits on that side; turn so this side faces -Y (front)
    turn = {"front": 0, "back": 180, "side": -90, "left": 90}[best]
    if turn:
        roots = [o for o in objs if o.parent is None or o.parent not in objs]
        rot = Matrix.Rotation(math.radians(turn), 4, "Z")
        for o in roots:
            o.matrix_world = rot @ o.matrix_world
        bpy.context.view_layer.update()
        for o in objs:
            if o.type == "MESH" and o.parent is None:
                loc, q, sca = o.matrix_basis.decompose()
                o.data.transform(Matrix.LocRotScale(None, q, sca))
                o.matrix_basis = Matrix.Translation(loc)
                o.data.update()
    return {"matched_view": best, "rotated_deg": turn, "scores": scores, "confident": True}
