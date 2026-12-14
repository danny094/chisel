# SPDX-License-Identifier: AGPL-3.0-or-later
"""Basis-local planes and independent mirrored strand samples."""

import numpy as np

from .strand_presets import PRESETS

MIRROR_ERROR = "Die Spiegelung passt nicht eindeutig auf dieselbe Oberfläche."


def profile(graph):
    value = graph.get("profile","round")
    if type(value) is not str or value not in ("round","flat",*PRESETS):
        raise ValueError("Ungültiges Strangprofil.")
    return value


def mirror_plane(graph, scale):
    if "mirror" not in graph:
        return None
    value = graph["mirror"]
    if not isinstance(value,dict) or value.get("mode") not in ("center","points"):
        raise ValueError("Ungültige Spiegelebene.")
    x = value.get("x")
    if type(x) not in (float,int) or not np.isfinite(x):
        raise ValueError("Ungültige Spiegelebene.")
    if value["mode"] == "points":
        points = np.asarray([value.get("a"),value.get("b")],dtype=float)
        if points.shape != (2,3) or not np.isfinite(points).all():
            raise ValueError("Ungültige Spiegelebene.")
        a,b = points
        if (abs(a[0]-b[0]) < scale*0.02 or np.linalg.norm(a[1:]-b[1:]) > scale*0.025
                or abs(x-(a[0]+b[0])/2) > scale*1e-6):
            raise ValueError("A und B brauchen dieselbe lokale Höhe und Tiefe.")
    return x


def reflected_samples(samples, graph, tree, scale, cast):
    x = mirror_plane(graph,scale)
    centers, radii = samples[:,:3],samples[:,3]
    sides = centers[:,0]-x
    if np.any(np.abs(sides) <= radii) or np.any(sides*sides[0]<=0):
        raise ValueError(MIRROR_ERROR)
    from mathutils import Vector
    direction = Vector((-graph["normal"][0],*graph["normal"][1:]))
    result = []
    for center,radius in zip(centers,radii):
        expected = (2*x-center[0],*center[1:])
        try:
            point,_,normal = cast(tree,expected,direction,scale,with_normal=True)
        except ValueError:
            raise ValueError(MIRROR_ERROR) from None
        if (point-Vector(expected)).length > scale*0.006 or abs(point.x-x) <= radius:
            raise ValueError(MIRROR_ERROR)
        result.append((*point,radius,*normal) if samples.shape[1]==7 else (*point,radius))
    return np.array(result)
