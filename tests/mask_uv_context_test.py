# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Run in Blender with --background --factory-startup --python tests/mask_uv_context_test.py."""
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from chisel_mcp import mask_uv
from chisel_mcp.blender_ops import ToolError

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add()
first = bpy.context.object
bpy.ops.mesh.primitive_cube_add(location=(3, 0, 0))
second = bpy.context.object
first.select_set(True)
initial_uv = second.data.uv_layers.new(name="Original")
initial_uv.data[0].uv = (0.125, 0.75)
mask = dict(id="m0001", name="Wange", folder=None, color="#e8a47c",
            verts=[(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)], faces=[[0, 1, 2, 3]])

def context():
    view = bpy.context.view_layer
    return (bpy.context.mode, view.objects.active, tuple(sorted(x.name for x in bpy.context.selected_objects)))

with TemporaryDirectory(prefix="chisel-uv-context-") as temp:
    project = SimpleNamespace(masks=lambda: [mask], folders=lambda: [], exports_dir=Path(temp))
    expected = context()
    for _ in range(2):
        result = mask_uv.layout(project)
        assert len(result["masks"][0]["faces"][0]) == 4
        assert context() == expected, context()
    export = mask_uv.export(project)
    assert "masks_uv.glb" in export["files"], export
    assert any(file.endswith((".png", ".svg")) for file in export["files"]), export
    assert context() == expected, context()
    assert tuple(initial_uv.data[0].uv) == (0.125, 0.75)
    assert not any(obj.name.startswith(mask_uv.TMP) for obj in bpy.context.scene.objects)
    bpy.ops.object.mode_set(mode="EDIT")
    expected = context()
    for operation in (mask_uv.layout, mask_uv.export):
        try:
            operation(project)
        except ToolError:
            pass
        else:
            raise AssertionError("UV must decline a non-object-mode context")
        assert context() == expected, context()
    bpy.ops.object.mode_set(mode="OBJECT")

print("UV CONTEXT OK: two layouts, GLB and layout export, active and multi-selection preserved, native Edit untouched")
