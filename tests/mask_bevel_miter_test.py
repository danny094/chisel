# SPDX-License-Identifier: AGPL-3.0-or-later
"""blender -b --factory-startup --python-exit-code 1 --python tests/mask_bevel_miter_test.py"""
import math
from pathlib import Path
import sys

import bmesh
import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from chisel_mcp import mask_bevel
from chisel_mcp.project import Project


def corner():
    # Three 40 mm cells, rotated like the viewer fixture. Inside and front edge.
    outline = [(-40, 0), (0, 0), (0, 40), (-40, 40), (40, 0), (40, 40), (-40, -40), (0, -40)]
    verts = [[round(t / 1000, 5) for t in (.8*x + .6*y, -.48*x + .64*y + .6*z, .36*x - .48*y + .8*z)]
             for y in (-20, 20) for x, z in outline]
    front = [[0, 1, 2, 3], [1, 4, 5, 2], [6, 7, 1, 0]]
    rim = [0, 6, 7, 1, 4, 5, 2, 3]
    faces = front + [[i+8 for i in reversed(f)] for f in front]
    faces += [[a, a+8, b+8, b] for a, b in zip(rim, rim[1:] + rim[:1])]
    return dict(verts=verts, faces=faces, face_groups=[3, 4, 2, 3, 4, 2, 5, 6, 1, 7, 8, 9, 10, 11])


def hole():
    # The earlier hole-normal regression: 2 mm plate and a 32-edge through rim.
    section = [(-34, 20.4), (-34, 34), (-75, 50), (-75, 30)]
    section += [(-54.5 - 4*math.sin(i*math.pi/16), 33.6 + 4*math.cos(i*math.pi/16)) for i in range(32)]
    verts = [[round(t / 1000, 5) for t in (x, y, z)] for y in (-37.5, -35.5) for x, z in section]
    front = [[0, *range(25, 8, -1), 2, 3], [2, *range(9, 3, -1), *range(35, 24, -1), 0, 1]]
    faces = front + [[i+36 for i in reversed(f)] for f in front]
    edges = [[i, i+1 if i < 35 else 4] for i in range(4, 36)]
    faces += [[a, b, b+36, a+36] for a, b in edges]
    faces += [[a, a+36, b+36, b] for a, b in ((0, 1), (1, 2), (2, 3), (3, 0))]
    return dict(verts=verts, faces=faces, face_groups=[7, 7, 9, 9] + [8]*32 + [10]*4), edges


def operator(cage, row):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bpy.data.meshes.new("Control")
    mesh.from_pydata(cage["verts"], [], cage["faces"])
    mesh.update()
    obj = bpy.data.objects.new("Control", mesh)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.context.tool_settings.mesh_select_mode = (False, True, False)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bm = bmesh.from_edit_mesh(mesh)
    bm.verts.ensure_lookup_table()
    for i, j in row["edges"]:
        bm.edges.get((bm.verts[i], bm.verts[j])).select_set(True)
    bm.select_flush_mode()
    bmesh.update_edit_mesh(mesh)
    assert sum(e.select for e in bm.edges) == len(row["edges"])
    assert bpy.ops.mesh.bevel(
        offset=row["width"], offset_type="OFFSET", segments=row["segments"], profile=.5,
        affect="EDGES", clamp_overlap=True, loop_slide=True, miter_outer="SHARP",
        miter_inner=row.get("miter_inner", "SHARP"), spread=row["width"], vmesh_method="ADJ"
    ) == {"FINISHED"}
    bpy.ops.object.mode_set(mode="OBJECT")
    return [list(obj.matrix_world @ v.co) for v in mesh.vertices], [list(p.vertices) for p in mesh.polygons]


def cycle(f):
    # Allow renumbering and another start vertex, not flipped normals.
    return min(tuple(f[i:] + f[:i]) for i in range(len(f)))


def check(cage, row, expected):
    rows = mask_bevel.checked_modifiers([row], cage["faces"])
    assert rows == [row]
    source = dict(cage, modifiers=rows)
    result = mask_bevel.bevel_cage(source)
    single = mask_bevel.bevel_cage(source, only=0)
    exported = mask_bevel.with_modifiers(source)
    for key in ("verts", "faces", "face_groups"):
        assert result[key] == single[key] == exported[key]
    for i, j in enumerate(result["fmap"]):
        assert result["face_groups"][j] == cage["face_groups"][i]
    v, f = operator(cage, row)
    distance = np.linalg.norm(np.array(v)[:, None, :] - np.array(result["verts"])[None, :, :], axis=2)
    ids = distance.argmin(1)
    assert len(set(ids)) == len(v) == len(result["verts"])
    assert distance.min(1).max() < 1e-6  # 1 micrometre in world space
    assert len(f) == len(result["faces"]) == expected
    assert {cycle([ids[i] for i in face]) for face in f} == {cycle(face) for face in result["faces"]}
    result["verts"], _, _ = Project._check_net(result["verts"], result["faces"], result["mir"])
    assert not mask_bevel.collapsed_faces(cage, result)
    print(row.get("miter_inner", "legacy"), expected, "faces, max error mm", distance.min(1).max()*1000)
    return result


if __name__ == "__main__":
    if not bpy.app.background or "--factory-startup" not in sys.argv:
        raise RuntimeError("Use a separate background Blender with --factory-startup")
    mesh = corner()
    bevel = dict(type="bevel", edges=[[1, 7], [1, 9]], width=.012, segments=12, show=True)
    assert check(mesh, bevel, 39) == check(mesh, dict(bevel, miter_inner="SHARP"), 39)
    check(mesh, dict(bevel, miter_inner="ARC"), 147)
    try:
        mask_bevel.checked_modifiers([dict(bevel, miter_inner="PATCH")], mesh["faces"])
    except ValueError:
        pass
    else:
        raise AssertionError("Invalid inner miter accepted")
    plate, rim = hole()
    check(plate, dict(bevel, edges=[sorted(e) for e in rim], width=.0003, segments=4), 168)
    for value in ("SHARP", "ARC"):
        source = dict(mesh, modifiers=[dict(bevel, edges=[[1, 9]], width=.044, miter_inner=value)])
        result = mask_bevel.bevel_cage(source)
        result["verts"], _, _ = Project._check_net(result["verts"], result["faces"], result["mir"])
        assert len(mask_bevel.collapsed_faces(source, result)) == 2
