# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Everything that touches bpy, split by topic. Call only on the main thread (see dispatch.py).

Other modules keep using `from . import blender_ops`; blender_ops.py re-exports all of this."""
