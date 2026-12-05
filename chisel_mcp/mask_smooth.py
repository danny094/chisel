# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""The binding "Glatt" of a mask: {mm, iter, points}. The listed points lie on the smoothed model
(surface_smooth.py, `iter` rounds, which the viewer derived from `mm`) instead of on every dent of it; all
other points keep their binding (exact on the model, free, plane, chain)."""


def checked_smooth(value, n_verts):
    if not value:
        return None
    if not (isinstance(value, dict) and value.keys() <= {"mm", "iter", "points"}
            and isinstance(value.get("mm"), (int, float)) and 0.1 <= value["mm"] <= 100
            and type(value.get("iter")) is int and 1 <= value["iter"] <= 200
            and isinstance(value.get("points"), list)):
        raise ValueError("smooth: {mm: 0.1..100, iter: 1..200, points: [point indices]} or null")
    pts = value["points"]
    if not all(type(i) is int and 0 <= i < n_verts for i in pts) or len(set(pts)) != len(pts):
        raise ValueError("smooth: duplicate or unknown point")
    return {"mm": float(value["mm"]), "iter": value["iter"], "points": sorted(pts)} if pts else None


def renumbered(smooth, vmap):
    """after Blender renumbered the points (bevel): the smooth points that still exist"""
    if not smooth:
        return None
    pts = sorted({vmap[i] for i in smooth["points"] if i < len(vmap) and vmap[i] is not None})
    return dict(smooth, points=pts) if pts else None
