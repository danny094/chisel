# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run with Blender -b --factory-startup --python-exit-code 1 --python tests/rig_glb.py."""
import json
import math
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory

import bpy
from mathutils import Matrix

sys.path.insert(0, str(Path.cwd()))
from chisel_mcp.ops.files import file_export
from chisel_mcp.ops.versions import _export_preview
from chisel_mcp.project import Project
from chisel_mcp.rig_binding import points, weights, trial
from chisel_mcp.rig_studio import KEY


def matrices(path):
    data = path.read_bytes()
    length = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20:20 + length])
    assert not doc.get("animations")
    accessor = doc["accessors"][doc["skins"][0]["inverseBindMatrices"]]
    view = doc["bufferViews"][accessor["bufferView"]]
    start = 28 + length + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    return data[start:start + accessor["count"] * 64]


def snapshot():
    return (mesh.data.as_pointer(), weights(mesh), [tuple(v.co) for v in mesh.data.vertices],
            [tuple(f.vertices) for f in mesh.data.polygons], mesh.find_armature().as_pointer(),
            [tuple(row) for row in bone.matrix_basis], set(bpy.data.meshes), set(bpy.data.objects),
            bpy.context.active_object, bpy.context.mode, set(bpy.context.selected_objects))


def check_surface(obj, expected):
    actual = points(obj)
    assert max(min((p - q).length for q in actual) for p in expected) < 1e-5
    assert max(min((p - q).length for q in expected) for p in actual) < 1e-5


with TemporaryDirectory() as tmp:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    project = Project(Path(tmp))
    bpy.ops.object.armature_add(enter_editmode=True)
    rig = bpy.context.object
    rig[KEY] = "test"
    parent = rig.data.edit_bones[0]
    child = rig.data.edit_bones.new("forearm")
    child.parent = parent
    child.head = parent.tail
    child.tail = (0, 0, 2)
    child.use_connect = True
    bpy.ops.object.mode_set(mode="OBJECT")
    bone = rig.pose.bones["forearm"]
    bpy.ops.mesh.primitive_cube_add(size=0.2, location=(0, 0, 1.5))
    mesh = bpy.context.object
    mesh.modifiers.new("Armature", "ARMATURE").object = rig
    group = mesh.vertex_groups.new(name=bone.name)
    group.add(list(range(8)), 1.0, "REPLACE")
    group.lock_weight = True
    original = snapshot()
    try:
        trial(mesh, rig, True, [[0, 1]])
        raise AssertionError("locked weights accepted")
    except ValueError as error:
        assert str(error) == "rig:locked"
    assert original == snapshot()
    files, expected, binds = [], {}, set()
    for angle in (0, 90):
        bone.rotation_mode = "XYZ"
        bone.rotation_euler.x = math.radians(angle)
        expected[angle] = points(mesh)
        before = snapshot()
        for preview in (True, False):
            path = Path(tmp) / f"preview{angle}.glb"
            if preview:
                _export_preview(path)
            else:
                path = Path(file_export(project, f"file{angle}")["path"])
            assert before == snapshot()
            binds.add(matrices(path))
            files.append((angle, path))
    assert len(binds) == 1 and (expected[0][0] - expected[90][0]).length > 0.1
    for angle, path in files:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(path))
        obj, = [o for o in bpy.context.scene.objects if o.type == "MESH" and o.find_armature()]
        check_surface(obj, expected[angle])
        joint = obj.find_armature().pose.bones["forearm"]
        saved = joint.matrix_basis.copy()
        joint.matrix_basis = Matrix.Identity(4)
        check_surface(obj, expected[0])
        joint.matrix_basis = saved
        check_surface(obj, expected[angle])
    print("PASS glTF initial pose, rest matrices, reset, exact source and locked weights")
