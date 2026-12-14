# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""The figure of a reference picture from BiRefNet, when the person has it (the TRELLIS backend brings it, inside
their ComfyUI). Much better than the colour rule on dark clothes against a dark background or bright skin against
a light one. Computed once per reference and kept as references/<rid>_alpha.npy (0..255); without BiRefNet the
caller falls back to the colour rule (refparts.mask.foreground)."""

import os
import subprocess
from pathlib import Path

import numpy as np

from .backends import wsl_path

SCRIPT = Path(__file__).parent / "refparts" / "cutout_birefnet.py"
_failed = {}  # (project folder, rid) -> why, so a broken setup is not tried again for every call


def _setup(app):
    """(runs_in_wsl, python, comfy_dir, weights) from the bound TRELLIS backend, or None."""
    try:
        backends = app.backends.all()
    except Exception:
        return None
    for b in backends:
        cmd = list(b.spec.get("command") or [])
        args = {cmd[i]: cmd[i + 1] for i in range(len(cmd) - 1) if cmd[i].startswith("--")}
        if all(k in args for k in ("--birefnet", "--comfy-dir", "--cutout-python")):
            wsl = bool(cmd) and Path(cmd[0]).name.lower() == "wsl.exe"
            return wsl, args["--cutout-python"], args["--comfy-dir"], args["--birefnet"]
    return None


def cache_file(project, rid):
    return project.references_dir / f"{rid}_alpha.npy"


def alpha(app, rid, picture, shape):
    """BiRefNet mask (H, W) uint8 for the stored reference picture, or (None, why)."""
    project = app.project
    cached = cache_file(project, rid)
    if cached.is_file():
        try:
            mask = np.load(cached)
            if mask.shape == tuple(shape):
                return mask, "birefnet"
        except (OSError, ValueError):
            pass
    key = (str(project.root), rid)
    if key in _failed:
        return None, _failed[key]
    setup = _setup(app)
    if setup is None:
        return None, "no BiRefNet set up (it comes with the TRELLIS backend)"
    wsl, python, comfy, weights = setup
    out = project.references_dir / f"{rid}_alpha_tmp.npy"
    conv = wsl_path if wsl else str
    cmd = [python, conv(SCRIPT), comfy, weights, conv(picture), conv(out)]
    if wsl:
        cmd = ["wsl.exe", "-e"] + cmd
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=180,
                             creationflags=0x08000000 if os.name == "nt" else 0)  # no console window
        if res.returncode != 0 or not out.is_file():
            raise RuntimeError((res.stderr or res.stdout or "no output")[-300:])
        mask = np.load(out)
        if mask.shape != tuple(shape):
            raise RuntimeError(f"mask {mask.shape} does not fit the picture {tuple(shape)}")
    except Exception as error:  # the colour rule still works
        _failed[key] = f"BiRefNet failed: {error}"
        return None, _failed[key]
    finally:
        out.unlink(missing_ok=True)
    np.save(cached, mask)
    return mask, "birefnet"


def forget(project, rid):
    _failed.pop((str(project.root), rid), None)
