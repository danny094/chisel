# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Runs QuadriFlow in a SEPARATE headless Blender (started by retopo.py), so a hang can be killed after a timeout
without freezing the person's Blender. Args after `--`: <in.blend> <out.npz> <target_faces> <sharp 0/1> <seed>"""
import sys

import bpy
import numpy as np

src, out, target, sharp, seed = sys.argv[sys.argv.index("--") + 1:][:5]
with bpy.data.libraries.load(src) as (data_from, data_to):
    data_to.objects = list(data_from.objects)
obj = next(o for o in data_to.objects if o is not None and o.type == "MESH")
scene = bpy.context.scene
scene.collection.objects.link(obj)
bpy.context.view_layer.objects.active = obj
obj.select_set(True)
print("CHISEL_QF start", len(obj.data.polygons), flush=True)
res = bpy.ops.object.quadriflow_remesh(target_faces=int(target), use_preserve_sharp=sharp == "1",
                                       use_preserve_boundary=True, use_mesh_symmetry=False,
                                       smooth_normals=False, seed=int(seed))
me = obj.data
if "FINISHED" not in res or not len(me.polygons):
    print("CHISEL_QF failed", res, flush=True)
    sys.exit(3)
co = np.empty(len(me.vertices) * 3, dtype=np.float64)
me.vertices.foreach_get("co", co)
lt = np.empty(len(me.polygons), dtype=np.int32)
me.polygons.foreach_get("loop_total", lt)
lv = np.empty(len(me.loops), dtype=np.int32)
me.loops.foreach_get("vertex_index", lv)
np.savez(out, co=co.reshape(-1, 3), loop_total=lt, loop_verts=lv)
print("CHISEL_QF done", len(me.polygons), flush=True)
