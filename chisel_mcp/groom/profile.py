# SPDX-License-Identifier: AGPL-3.0-or-later
"""Normalized arc-length profiles, independent of Blender and brush types."""
import numpy as np


def sample(knots, curve):
    values = np.asarray(knots, float)
    if values.shape != (5,) or not np.isfinite(values).all() or values.min() < 0 or values.max() > 100:
        raise ValueError("Ungültiges Profil / Invalid profile")
    distances = np.linalg.norm(np.diff(curve, axis=0), axis=1).cumsum()
    if distances[-1] <= 0:
        raise ValueError("Zero length")
    return np.interp(np.r_[0., distances] / distances[-1], np.linspace(0, 1, 5), values / 100)
