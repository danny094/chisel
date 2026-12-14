# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""A cheap fingerprint of the scene: objects, their placement, visibility, modifiers, materials and mesh points.
Leaving Full Mode saves a step only when it differs from the last step (no empty "Edited by you")."""

import hashlib

import bpy
import numpy as np


def scene_fingerprint():
    h = hashlib.sha1()
    for o in sorted(bpy.context.scene.objects, key=lambda o: o.name):
        h.update(f"{o.name}|{o.type}|{o.hide_get()}|{o.hide_render}|{o.parent.name if o.parent else ''}".encode())
        h.update(np.array(o.matrix_world, np.float32).tobytes())
        h.update(np.array([*o.location, *o.rotation_euler, *o.rotation_quaternion, *o.scale], np.float32).tobytes())  # before the depsgraph
        h.update("|".join(f"{m.name}:{m.type}:{m.show_viewport}" for m in o.modifiers).encode())
        h.update("|".join(s.material.name if s.material else "" for s in o.material_slots).encode())
        if o.type == "MESH":
            me = o.data
            co = np.empty(len(me.vertices) * 3, np.float32)
            me.vertices.foreach_get("co", co)
            h.update(co.tobytes())
            h.update(f"{len(me.edges)}|{len(me.polygons)}".encode())
    return h.hexdigest()
