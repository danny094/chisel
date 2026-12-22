# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""sculpt_region and soft deformations."""

import numpy as np
from mathutils import Vector, noise

from .base import ToolError, ensure_object_mode, get_object, mesh_arrays

def _falloff(d, kind):
    d = np.clip(d, 0.0, 1.0)
    if kind == "linear":
        w = 1.0 - d
    elif kind == "constant":
        w = np.ones_like(d)
    elif kind == "sharp":
        w = (1.0 - d) ** 2
    else:  # smooth
        w = (1.0 - d) ** 2 * (1.0 + 2.0 * d)
    return w


def sculpt_region(object, operation, center=None, radius=None, vertex_group=None, strength=0.3,
                  falloff="smooth", symmetric_x=False, iterations=3, offset=None, scale=4.0, seed=0, *, project=None):
    ensure_object_mode()
    obj = get_object(object, mesh=True)
    me = obj.data
    co, edges = mesh_arrays(me)
    n = len(co)
    if n == 0:
        raise ToolError("Mesh has no vertices")
    mw = obj.matrix_world
    inv = mw.inverted()
    mean_scale = sum(abs(s) for s in mw.to_scale()) / 3.0 or 1.0

    if vertex_group:
        group = obj.vertex_groups.get(vertex_group)
        if group is None:
            raise ToolError(f"Vertex group '{vertex_group}' not found on {obj.name}")
        w = np.zeros(n)
        for v in me.vertices:
            for g in v.groups:
                if g.group == group.index:
                    w[v.index] = g.weight
        r_local = float(np.linalg.norm(co[w > 0].max(0) - co[w > 0].min(0))) / 2 if (w > 0).any() else 1.0
    else:
        if center is None or radius is None:
            raise ToolError("Give either center+radius (world space) or vertex_group")
        c = np.array(inv @ Vector(center))
        r_local = float(radius) / mean_scale
        if r_local <= 0:
            raise ToolError("radius must be > 0")
        w = _falloff(np.linalg.norm(co - c, axis=1) / r_local, falloff)
        w[np.linalg.norm(co - c, axis=1) >= r_local] = 0.0
        if symmetric_x:
            c2 = c.copy()
            c2[0] = -c2[0]
            d2 = np.linalg.norm(co - c2, axis=1)
            w2 = _falloff(d2 / r_local, falloff)
            w2[d2 >= r_local] = 0.0
            w = np.maximum(w, w2)

    from ..sculpt_masks import region_protection
    protection = region_protection(project, obj)
    if protection is not None:
        inside = (w > 0).any()
        w *= 1 - np.clip(protection, 0, 1)
        if inside and not (w > 0).any():
            raise ToolError("All points in this region are protected by Sculpt masks.")
    mask = w > 0
    affected = int(mask.sum())
    if affected == 0:
        raise ToolError("No vertices inside the region. Check center/radius with scene_inspect or mesh_analyze.")

    normals = np.empty(n * 3)
    me.vertex_normals.foreach_get("vector", normals)
    normals = normals.reshape(-1, 3)
    amount = float(strength) * r_local

    if operation in ("inflate", "deflate"):
        sign = 1.0 if operation == "inflate" else -1.0
        co += normals * (sign * amount * w)[:, None]
    elif operation == "smooth":
        if not len(edges):
            raise ToolError("Mesh has no edges to smooth")
        a, b = edges[:, 0], edges[:, 1]
        degree = np.bincount(np.concatenate([a, b]), minlength=n).astype(float)
        degree[degree == 0] = 1
        factor = np.clip(float(strength), 0.0, 1.0) * w
        for _ in range(max(1, min(50, int(iterations)))):
            total = np.zeros_like(co)
            np.add.at(total, a, co[b])
            np.add.at(total, b, co[a])
            co += (total / degree[:, None] - co) * factor[:, None]
    elif operation == "flatten":
        weights = w[mask]
        point = (co[mask] * weights[:, None]).sum(0) / weights.sum()
        plane_n = (normals[mask] * weights[:, None]).sum(0)
        plane_n /= np.linalg.norm(plane_n) or 1.0
        dist = (co - point) @ plane_n
        co -= np.outer(dist * np.clip(float(strength), 0, 1) * w, plane_n)
    elif operation in ("noise", "crack"):
        noise.seed_set(int(seed))
        idx = np.nonzero(mask)[0]
        k = float(scale) / max(r_local, 1e-6)
        values = np.empty(len(idx))
        for j, i in enumerate(idx):
            p = Vector(co[i] * k)
            if operation == "noise":
                values[j] = noise.fractal(p, 1.0, 2.0, 4)
            else:
                values[j] = noise.ridged_multi_fractal(p, 1.0, 2.0, 4, 1.0, 2.0)
        if operation == "crack":
            top = values.max() or 1.0
            values = -np.clip(values / top, 0, 1) ** 6
        co[idx] += normals[idx] * (amount * w[idx] * values)[:, None]
    elif operation == "move":
        if offset is None:
            raise ToolError("move needs offset [x, y, z] in world space")
        local = np.array(inv.to_3x3() @ Vector(offset))
        co += np.outer(w, local)
    else:
        raise ToolError("operation must be inflate, deflate, smooth, flatten, noise, crack or move")

    me.vertices.foreach_set("co", co.ravel())
    me.update()
    result = {"object": obj.name, "operation": operation, "affected_verts": affected, "total_verts": n}
    if affected < 50:
        result["hint"] = "Few vertices affected. Raise resolution first (mesh_modify remesh_voxel or subdivide)."
    return result
