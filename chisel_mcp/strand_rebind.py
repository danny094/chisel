# SPDX-License-Identifier: AGPL-3.0-or-later
"""Verify the surface on both sides of a known voxel remesh, never an arbitrary stale binding."""

from mathutils import Vector
from mathutils.bvhtree import BVHTree

from .strand_features import mirror_plane


def verify_remesh(graph, before, after, samples, voxel, cast):
    """Require unique, nearby and mutually consistent hits along the full sampled path."""
    def tree(surface):
        return BVHTree.FromPolygons(surface[3].tolist(), surface[4].tolist(), all_triangles=True)

    old, new = tree(before), tree(after)
    scale = min(before[2], after[2])
    tolerance = min(1.5 * voxel, 0.02 * scale)
    direction = Vector(graph["normal"])
    plane = mirror_plane(graph, scale)
    reflected = Vector((-direction.x, direction.y, direction.z))

    def check(center, axis):
        previous, _, n = cast(old, center, axis, before[2], with_normal=True)
        current, _, m = cast(new, previous, axis, after[2], with_normal=True)
        if ((previous - current).length > tolerance or n.dot(m) < 0.7
                or (center - current).length > scale * 0.006):
            raise ValueError("Die verformte Strangfläche ist nicht eindeutig.")

    for point in samples:
        center = Vector(point[:3])
        check(center, direction)
        if plane is not None:
            center.x = 2 * plane - center.x
            check(center, reflected)
