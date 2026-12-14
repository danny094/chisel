# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Outlines of a part mask as simplified polygons in image pixels (the main piece and big extra pieces)."""

import numpy as np

from .mask import downsample, label


def _trace(mask):
    """Outer border of one blob of a small boolean grid as a list of (x, y) cells (Moore neighbour tracing)."""
    h, w = mask.shape
    ys, xs = np.nonzero(mask)
    if not len(ys):
        return []
    start = (int(ys.min()), int(xs[ys == ys.min()].min()))
    dirs = [(0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1)]  # (dy, dx), clockwise
    pts = [start]
    cur, back = start, 4  # we came from the left
    for _ in range(4 * h * w):
        for i in range(8):
            d = (back + 1 + i) % 8
            ny, nx = cur[0] + dirs[d][0], cur[1] + dirs[d][1]
            if 0 <= ny < h and 0 <= nx < w and mask[ny, nx]:
                cur, back = (ny, nx), (d + 4) % 8
                break
        else:
            break
        if cur == start:
            break
        pts.append(cur)
    return [(x, y) for y, x in pts]


def _simplify(pts, tol):
    """Douglas-Peucker on an open line."""
    if len(pts) < 4:
        return pts
    a, b = np.array(pts[0], float), np.array(pts[-1], float)
    ab = b - a
    n = np.hypot(*ab) or 1.0
    d = [abs(ab[0] * (p[1] - a[1]) - ab[1] * (p[0] - a[0])) / n for p in pts]
    i = int(np.argmax(d))
    if d[i] <= tol:
        return [pts[0], pts[-1]]
    return _simplify(pts[:i + 1], tol)[:-1] + _simplify(pts[i:], tol)


def outlines(mask, x0, y0, min_share=0.08, max_blobs=3):
    small, f = downsample(mask, 192)
    lab, n = label(small)
    if not n:
        return []
    sizes = sorted(((int((lab == k).sum()), k) for k in range(1, n + 1)), reverse=True)
    out = []
    for size, k in sizes[:max_blobs]:
        if size < sizes[0][0] * min_share:
            break
        ring = _trace(lab == k)
        if len(ring) > 3:  # a closed ring: split at the point farthest from the start, simplify both halves
            far = int(np.argmax([(x - ring[0][0]) ** 2 + (y - ring[0][1]) ** 2 for x, y in ring]))
            ring = _simplify(ring[:far + 1], 0.8)[:-1] + _simplify(ring[far:] + ring[:1], 0.8)[:-1]
        out.append([[int(x0 + (x + 0.5) * f), int(y0 + (y + 0.5) * f)] for x, y in ring])
    return out
