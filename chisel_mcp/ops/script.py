# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""run_python (only when allowed)."""

import contextlib
import io

import bpy
import numpy as np
from mathutils import Vector

def run_python(code):
    buffer = io.StringIO()
    env = {"bpy": bpy, "C": bpy.context, "D": bpy.data, "Vector": Vector, "np": np, "result": None}
    with contextlib.redirect_stdout(buffer):
        exec(compile(code, "<chisel>", "exec"), env)
    return {"stdout": buffer.getvalue()[-6000:], "result": repr(env.get("result"))[:4000]}
