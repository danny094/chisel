# SPDX-License-Identifier: AGPL-3.0-or-later
"""Strand support validation and unambiguous directional surface projection.

This policy is specific to projected strands; retain its tolerances and rejection
rules here rather than assuming nearest-point attachment is interchangeable.
"""

import numpy as np
from mathutils import Vector

from .sculpting import surface_arrays, surface_key, target


def surface(name, project=None, *, verified=None):
    obj = verified if verified is not None else target(name, project)
    if any(m.show_viewport for m in obj.modifiers):
        raise ValueError("Strang unterstützt auf dem Basisobjekt keine aktiven Ansichts-Modifier.")
    pos, triangles, transform = surface_arrays(obj)
    verts = pos.reshape(-1, 3)
    if not len(verts) or not len(triangles) or not np.isfinite(verts).all():
        raise ValueError("Ungültige Oberfläche für den Strang.")
    key = surface_key(pos,triangles,transform)
    scale = float(np.linalg.norm(np.ptp(verts, axis=0))) / 2
    if scale <= 1e-6:
        raise ValueError("Ungültige Oberfläche für den Strang.")
    return obj, key, scale, verts, triangles.reshape(-1, 3)


def cast(tree,raw,direction,scale,with_normal=False):
    reach, epsilon = scale*0.24, scale*0.00001
    loc, normal, index, distance = tree.ray_cast(Vector(raw)+reach*direction,-direction,2*reach)
    if loc is None or normal.dot(direction) < 0.3:
        raise ValueError("Strang verlässt die eindeutige Oberfläche.")
    second = tree.ray_cast(loc-epsilon*direction,-direction,max(0,2*reach-distance-epsilon))
    if second[0] is not None:
        raise ValueError("Mehrdeutige Oberfläche für den Strang.")
    return (loc,index,normal) if with_normal else (loc,index)
