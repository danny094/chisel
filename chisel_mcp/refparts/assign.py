# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Assign foreground by coverage. Ignore shapes have priority, then the smallest covering part wins.
Only regular rectangles can pick up nearby unmarked pixels."""

import numpy as np

from .mask import own_figure

NEAR = 0.04  # share of the view's diagonal: how far outside its box a pixel may still join a part


def polygon_mask(points, x0, y0, w, h):
    """Even-odd fill of a polygon (image pixels) on a (h, w) grid whose corner is at (x0, y0)."""
    ys, xs = np.mgrid[0:h, 0:w]
    px, py = xs + x0 + 0.5, ys + y0 + 0.5
    inside = np.zeros((h, w), bool)
    pts = [(float(p[0]), float(p[1])) for p in points]
    for (ax, ay), (bx, by) in zip(pts, pts[1:] + pts[:1]):
        if ay == by:
            continue
        cond = (ay > py) != (by > py)
        xcross = ax + (py - ay) * (bx - ax) / (by - ay)
        inside ^= cond & (px < xcross)
    return inside


def assign(fg, view_box, parts):
    """Labels for the figure pixels inside view_box: 0 = unmarked, k = parts[k-1].
    Returns (labels, figure of the view, unmarked figure pixels)."""
    x0, y0, x1, y1 = view_box
    sub = own_figure(fg, view_box)
    h, w = sub.shape
    lab = np.zeros((h, w), np.int32)
    best = np.full((h, w), np.inf)
    near = np.full((h, w), np.inf)
    near_lab = np.zeros((h, w), np.int32)
    ys, xs = np.mgrid[0:h, 0:w]
    for k, part in enumerate(parts, 1):
        bx0, by0, bx1, by1 = part["box"]
        points = part.get("points")
        ignored = part.get("ignore")
        if points:
            cover = polygon_mask(points, x0, y0, w, h)
            size = max(1, int(cover.sum()))
        else:
            cover = np.zeros((h, w), bool)
            cover[max(0, by0 - y0):max(0, by1 - y0), max(0, bx0 - x0):max(0, bx1 - x0)] = True
            size = max(1, (bx1 - bx0) * (by1 - by0))
        priority = -np.inf if ignored else size
        take = cover & sub & (priority < best)
        lab[take] = k
        best[take] = priority
        if ignored or points:
            continue  # use only actual coverage for ignored shapes and polygons
        dx = np.maximum(0, np.maximum(bx0 - x0 - xs, xs - (bx1 - x0 - 1)))
        dy = np.maximum(0, np.maximum(by0 - y0 - ys, ys - (by1 - y0 - 1)))
        d = np.hypot(dx, dy)
        closer = d < near
        near[closer] = d[closer]
        near_lab[closer] = k
    rest = sub & (lab == 0)
    reach = NEAR * float(np.hypot(x1 - x0, y1 - y0))
    join = rest & (near <= reach)
    lab[join] = near_lab[join]
    return lab, sub, sub & (lab == 0)
