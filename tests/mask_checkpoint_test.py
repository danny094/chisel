# SPDX-License-Identifier: AGPL-3.0-or-later
"""blender -b --factory-startup --python-exit-code 1 --python tests/mask_checkpoint_test.py"""
import json
from pathlib import Path
import struct
import sys
import tempfile

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from chisel_mcp import blender_ops, mask_objects
from chisel_mcp.project import Project


def meshes(path):
    data = path.read_bytes()
    assert data[:4] == b'glTF' and data[16:20] == b'JSON'
    size, = struct.unpack_from('<I', data, 12)
    scene = json.loads(data[20:20 + size])
    return sorted(n['name'] for n in scene.get('nodes', []) if 'mesh' in n)


assert bpy.app.background and not bpy.data.filepath
with tempfile.TemporaryDirectory() as tmp:
    p = Project(Path(tmp) / 'Demo')
    blender_ops.open_project_scene(p)
    folder = p.add_folder('Test', [0, 0, 0])
    for name, z in [('Shown', 0), ('Hidden', 1)]:
        p.add_mask(folder['id'], name, '#9499a2', [[0, 0, z], [1, 0, z], [0, 1, z]],
                   [[0, 1, 2]], space=True, face_groups=[3])
    mask_objects.sync(p)
    bpy.context.scene.objects['Hidden'].hide_set(True)
    for ordinary in ([], ['Reference']):
        if ordinary:
            bpy.ops.mesh.primitive_cube_add()
            bpy.context.object.name = ordinary[0]
        step = blender_ops.checkpoint(p, 'Test', author='user', thumbnail=False)
        assert step['preview_masks'] == ['Shown']
        assert meshes(p.version_file(step['id'], 'model.glb')) == ordinary + ['Shown']
        assert meshes(p.version_file(step['id'], 'edit.glb')) == ordinary
        assert bpy.context.scene.objects['Shown'].visible_get()
        assert not bpy.context.scene.objects['Hidden'].visible_get()
    assert meshes(p.version_file('v0001', 'model.glb')) == ['Shown']
print('Saved mask snapshots and Full mode references OK')
