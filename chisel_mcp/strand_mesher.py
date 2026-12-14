# SPDX-License-Identifier: AGPL-3.0-or-later
"""Small implicit strand mesher for the isolated Y-strand prototype."""

from itertools import product

import numpy as np

FLAT_FACTOR = 0.4

CORNERS = np.array(list(product((0, 1), repeat=3)), dtype=np.int32)
TETS = ((0, 1, 3, 7), (0, 3, 2, 7), (0, 2, 6, 7),
        (0, 6, 4, 7), (0, 4, 5, 7), (0, 5, 1, 7))


def field_grid(samples, pitch):
    """Union of densely spaced balls. Only update a small neighborhood of each ball."""
    centers, radii = samples[:, :3], samples[:, 3]
    margin = radii[:, None] + 3 * pitch
    low = np.floor(np.min(centers - margin, axis=0) / pitch) * pitch + 0.23 * pitch
    high = np.max(centers + margin, axis=0)
    shape = np.ceil((high - low) / pitch).astype(int) + 1
    if np.prod(shape) > 2_000_000:
        raise ValueError("This prototype only evaluates small fixtures.")
    field = np.full(shape, pitch, dtype=np.float64)
    for sample in samples:
        center,radius = sample[:3],sample[3]
        a = np.maximum(0, np.floor((center - radius - pitch - low) / pitch).astype(int))
        b = np.minimum(shape, np.ceil((center + radius + pitch - low) / pitch).astype(int) + 1)
        distances = [(low[k] + pitch * np.arange(a[k], b[k]) - center[k]) ** 2 for k in range(3)]
        dx, dy, dz = distances
        square = dx[:, None, None] + dy[None, :, None] + dz[None, None, :]
        if len(sample) == 7:
            coords = [(low[k] + pitch*np.arange(a[k],b[k])-center[k])*sample[4+k] for k in range(3)]
            height = coords[0][:,None,None]+coords[1][None,:,None]+coords[2][None,None,:]
            square += (1/FLAT_FACTOR**2-1)*height**2
        ball = np.sqrt(square)-radius
        window = field[tuple(slice(x, y) for x, y in zip(a, b))]
        np.minimum(window, ball, out=window)
    return low, field


def iso_mesh(samples, pitch=0.014):
    low, field = field_grid(samples, pitch)
    inside = field < 0
    # Keep crossings away from lattice vertices without changing the inside mask.
    # This retains one linear field per tetrahedron and avoids near-zero-area slivers.
    field = np.where(inside, -1, 1) * np.maximum(abs(field), 0.025 * pitch)
    cube_shape = np.array(field.shape) - 1
    masks = [inside[tuple(slice(d, n + d) for d, n in zip(corner, cube_shape))] for corner in CORNERS]
    active = np.argwhere(np.logical_or.reduce(masks) & ~np.logical_and.reduce(masks))
    verts, faces, edges = [], [], {}
    stride = (field.shape[1] * field.shape[2], field.shape[2], 1)
    for base in active:
        pts = base + CORNERS
        value = field[tuple(pts.T)]
        ids = pts @ stride

        def vertex(a, b):
            edge = tuple(sorted((ids[a], ids[b])))
            idx = edges.get(edge)
            if idx is None:
                idx = edges[edge] = len(verts)
                t = value[a] / (value[a] - value[b])
                verts.append(low + pitch * ((1 - t) * pts[a] + t * pts[b]))
            return idx

        for tet in TETS:
            neg = [i for i in tet if value[i] < 0]
            pos = [i for i in tet if value[i] >= 0]
            if not neg or not pos:
                continue
            # AT and BT cross the same two positive corners. This orders the quad cyclically.
            if len(neg) == 2:
                a, b = neg
                c, d = pos
                ac, ad, bd, bc = vertex(a, c), vertex(a, d), vertex(b, d), vertex(b, c)
                faces.extend(((ac, ad, bd), (ac, bd, bc)))
            elif len(neg) == 1:
                faces.append(tuple(vertex(neg[0], i) for i in pos))
            else:
                faces.append(tuple(vertex(i, pos[0]) for i in neg))
    return verts, faces
