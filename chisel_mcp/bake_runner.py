# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Bakes a tangent-space normal map from a detailed source onto a low mesh in a SEPARATE headless Blender
(started by normal_bake.py), so a slow or memory-hungry bake can be stopped without freezing the person's Blender.
Args after `--`: <in.blend> <out.png> <size> <extrusion> <max_ray> <margin>"""
import sys

import bpy

src, out, size, extrusion, max_ray, margin = sys.argv[sys.argv.index("--") + 1:][:6]
size = int(size)
with bpy.data.libraries.load(src) as (data_from, data_to):
    data_to.objects = list(data_from.objects)
scene = bpy.context.scene
low = high = None
for o in data_to.objects:
    scene.collection.objects.link(o)
    if o.get("chisel_bake_role") == "low":
        low = o
    elif o.get("chisel_bake_role") == "high":
        high = o
if low is None or high is None:
    print("CHISEL_BAKE missing objects", flush=True)
    sys.exit(3)
image = bpy.data.images.new("chisel_normal", size, size, alpha=False)
image.colorspace_settings.name = "Non-Color"
image.generated_color = (0.5, 0.5, 1.0, 1.0)
mat = bpy.data.materials.new("chisel_bake")
mat.use_nodes = True
node = mat.node_tree.nodes.new("ShaderNodeTexImage")
node.image = image
mat.node_tree.nodes.active = node
low.data.materials.clear()
low.data.materials.append(mat)
for o in bpy.context.view_layer.objects:
    o.select_set(False)
high.select_set(True)
low.select_set(True)
bpy.context.view_layer.objects.active = low
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 1
bake = scene.render.bake
bake.use_selected_to_active = True
bake.use_cage = False
bake.cage_extrusion = float(extrusion)
bake.max_ray_distance = float(max_ray)
bake.margin = int(margin)
bake.normal_space = "TANGENT"
print("CHISEL_BAKE start", len(high.data.polygons), "->", len(low.data.polygons), flush=True)
res = bpy.ops.object.bake(type="NORMAL", normal_space="TANGENT", use_selected_to_active=True,
                          cage_extrusion=float(extrusion), max_ray_distance=float(max_ray), margin=int(margin),
                          uv_layer="Detail", use_clear=True)
if "FINISHED" not in res:
    print("CHISEL_BAKE failed", res, flush=True)
    sys.exit(4)
image.filepath_raw = out
image.file_format = "PNG"
image.save()
print("CHISEL_BAKE done", flush=True)
