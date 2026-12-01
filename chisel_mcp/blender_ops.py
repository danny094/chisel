# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Everything that touches bpy. Call only on the main thread (see dispatch.py).

The code lives in the package ops/ (one module per topic); this module re-exports every name, so existing
`from . import blender_ops` / `blender_ops.checkpoint(...)` keep working."""

from .ops import base as _base
from .ops import inspect as _inspect
from .ops import materials as _materials
from .ops import modify as _modify
from .ops import create as _create
from .ops import sculpt as _sculpt
from .ops import files as _files
from .ops import render as _render
from .ops import references as _references
from .ops import versions as _versions
from .ops import annotations as _annotations
from .ops import script as _script
from .ops import generated as _generated
from .ops import projects as _projects
from .ops import face_front as _face_front
from .ops import owner as _owner

for _module in (_base, _inspect, _materials, _modify, _create, _sculpt, _files, _render, _references, _versions, _annotations, _script, _generated, _projects, _face_front, _owner):
    globals().update({k: v for k, v in vars(_module).items() if not k.startswith('__')})
del _module
