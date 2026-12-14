# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Figure against background: which pixels belong to a figure, the separate shapes on a sheet, and the figure of
one view (without pieces of its neighbours)."""

import math
from collections import deque

import numpy as np


def foreground(px):
    """True where the picture is not the plain background (estimated from the border ring).

    Two thresholds: clearly figure (bright against the background) and maybe figure (only a little off the
    background, like the shadowed fur under a wolf's snout). Maybe-pixels count where they fill a dent in the
    figure; a gap that shows the background itself (between fingers, between legs) stays open."""
    rgb = px[..., :3].astype(np.float32)
    h, w = rgb.shape[:2]
    b = max(2, min(h, w) // 100)
    ring = np.concatenate([rgb[:b].reshape(-1, 3), rgb[-b:].reshape(-1, 3),
                           rgb[:, :b].reshape(-1, 3), rgb[:, -b:].reshape(-1, 3)])
    bg = np.median(ring, axis=0)
    dist = np.sqrt(((rgb - bg) ** 2).sum(-1))
    spread = float(np.percentile(np.sqrt(((ring - bg) ** 2).sum(-1)), 95))
    weak_thr = max(8.0, spread * 1.6)
    strong = dist > max(18.0, spread * 2.5, _otsu(dist) * 0.6)
    weak = dist > weak_thr
    if px.shape[-1] == 4:
        strong &= px[..., 3] > 32
        weak &= px[..., 3] > 32
    fg = _close(strong, max(2, round(max(h, w) / 400)))
    fg |= _close_coarse(fg, max(h, w) / 70) & weak  # dark dents at the outline (snout, mouth, armpit shadow)
    return _fill_holes(fg)


def _otsu(values):
    hist, edges = np.histogram(values, bins=64)
    mids = (edges[:-1] + edges[1:]) / 2
    total = hist.sum()
    best, thr = -1.0, float(mids[len(mids) // 2])
    w0 = s0 = 0.0
    sall = float((hist * mids).sum())
    for i in range(len(hist) - 1):
        w0 += hist[i]
        s0 += hist[i] * mids[i]
        w1 = total - w0
        if w0 == 0 or w1 == 0:
            continue
        m0, m1 = s0 / w0, (sall - s0) / w1
        between = w0 * w1 * (m0 - m1) ** 2
        if between > best:
            best, thr = between, float(mids[i])
    return thr


def _dilate(mask, r):
    """True where any pixel within a (2r+1) square is True."""
    out = mask.copy()
    h, w = mask.shape
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dy or dx:
                out[max(0, dy):h + min(0, dy), max(0, dx):w + min(0, dx)] |= \
                    mask[max(0, -dy):h + min(0, -dy), max(0, -dx):w + min(0, -dx)]
    return out


def _close(mask, r):
    """Morphological closing: thin dark cracks inside the figure (shadowed creases) close, the outline stays."""
    return ~_dilate(~_dilate(mask, r), r)


def _close_coarse(mask, radius):
    """Closing with a large radius, done on a coarse grid (fast); the result is only a candidate area."""
    small, f = downsample(mask, 256)
    r = max(1, round(radius / f))
    closed = ~_dilate(~_dilate(small, r), r)
    return np.repeat(np.repeat(closed, f, 0), f, 1)[:mask.shape[0], :mask.shape[1]]


def _fill_holes(fg, max_share=0.004):
    """Background pockets that do not reach the picture's edge and are small are figure."""
    figure, f = downsample(fg, 384)
    small = ~figure  # a cell is background only if no figure pixel is in it
    lab, n = label(small)
    if not n:
        return fg
    edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    sizes = np.bincount(lab.ravel(), minlength=n + 1)
    limit = max_share * small.size
    hole = np.zeros(n + 1, bool)
    for k in range(1, n + 1):
        hole[k] = k not in edge and sizes[k] < limit
    up = np.repeat(np.repeat(hole[lab], f, 0), f, 1)[:fg.shape[0], :fg.shape[1]]
    return fg | up


def downsample(mask, max_side=256):
    """A coarse grid where a cell is True if any pixel in it is: (grid, factor)."""
    f = max(1, math.ceil(max(mask.shape) / max_side))
    h, w = (mask.shape[0] + f - 1) // f, (mask.shape[1] + f - 1) // f
    pad = np.zeros((h * f, w * f), bool)
    pad[:mask.shape[0], :mask.shape[1]] = mask
    return pad.reshape(h, f, w, f).any(axis=(1, 3)), f


def label(small):
    """8-connected components of a small boolean grid: (labels, count)."""
    lab = np.zeros(small.shape, np.int32)
    n = 0
    h, w = small.shape
    for y0, x0 in zip(*np.nonzero(small)):
        if lab[y0, x0]:
            continue
        n += 1
        lab[y0, x0] = n
        queue = deque([(y0, x0)])
        while queue:
            y, x = queue.popleft()
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < h and 0 <= xx < w and small[yy, xx] and not lab[yy, xx]:
                        lab[yy, xx] = n
                        queue.append((yy, xx))
    return lab, n


def figures(fg, min_share=0.002):
    """Separate shapes on the sheet (each view, each detail panel), left to right in rows: [{box, area}]."""
    small, f = downsample(fg)
    lab, n = label(small)
    h, w = fg.shape
    up = np.repeat(np.repeat(lab, f, 0), f, 1)[:h, :w]
    out = []
    for k in range(1, n + 1):
        ys, xs = np.nonzero(lab == k)
        box = [int(xs.min() * f), int(ys.min() * f), int(min(w, (xs.max() + 1) * f)), int(min(h, (ys.max() + 1) * f))]
        bw, bh = box[2] - box[0], box[3] - box[1]
        area = int((fg[box[1]:box[3], box[0]:box[2]] & (up[box[1]:box[3], box[0]:box[2]] == k)).sum())
        if area < min_share * h * w or min(bw, bh) < 8 or area < 0.02 * bw * bh:  # specks, frame lines
            continue
        out.append({"box": box, "area": area})
    line_h = np.median([o["box"][3] - o["box"][1] for o in out]) if out else 0
    return sorted(out, key=lambda o: (round(o["box"][1] / max(line_h * 0.6, 1)), o["box"][0]))


def own_figure(fg, box, keep_share=0.3):
    """The figure pixels of one view: pieces that the box cuts (they go on outside it) and that are small next to
    the main figure belong to a neighbour on the sheet (the tail of the next wolf) and are dropped."""
    x0, y0, x1, y1 = box
    sub = fg[y0:y1, x0:x1].copy()
    small, f = downsample(sub, 256)
    lab, n = label(small)
    if n < 2:
        return sub
    sizes = np.bincount(lab.ravel(), minlength=n + 1)
    big = sizes[1:].max()
    h, w = fg.shape
    outside = {
        "top": fg[max(0, y0 - 2):y0, x0:x1].any(axis=0) if y0 > 0 else None,
        "bottom": fg[y1:min(h, y1 + 2), x0:x1].any(axis=0) if y1 < h else None,
        "left": fg[y0:y1, max(0, x0 - 2):x0].any(axis=1) if x0 > 0 else None,
        "right": fg[y0:y1, x1:min(w, x1 + 2)].any(axis=1) if x1 < w else None,
    }
    up = np.repeat(np.repeat(lab, f, 0), f, 1)[:sub.shape[0], :sub.shape[1]]
    for k in range(1, n + 1):
        if sizes[k] >= keep_share * big:
            continue
        m = up == k
        cut = ((outside["top"] is not None and (m[0] & outside["top"]).any())
               or (outside["bottom"] is not None and (m[-1] & outside["bottom"]).any())
               or (outside["left"] is not None and (m[:, 0] & outside["left"]).any())
               or (outside["right"] is not None and (m[:, -1] & outside["right"]).any()))
        if cut:
            sub[m] = False
    return sub
