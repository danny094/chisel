# SPDX-License-Identifier: AGPL-3.0-or-later
"""Native regression checks. Run only in a temporary factory-startup process with
the extracted Core package on sys.path. The runner supplies an isolated Project."""
from unittest.mock import patch


def check_sculpt_integrity(project):
    import base64
    import json

    import bpy
    import numpy as np

    from chisel_mcp import sculpt_remesh as rm, sculpt_strand as ss, sculpting
    from chisel_mcp.ops.base import ToolError

    assert bpy.app.background and not bpy.context.scene.objects and not project.versions()

    def mesh(name, vertices, faces):
        data = bpy.data.meshes.new(name)
        data.from_pydata(vertices, [], faces)
        data.update()
        obj = bpy.data.objects.new(name, data)
        bpy.context.scene.collection.objects.link(obj)
        bpy.context.view_layer.update()
        return obj

    def delta(count, indices, coordinates):
        def packed(rows, dtype):
            return base64.b64encode(np.asarray(rows, dtype=dtype).tobytes()).decode()
        return dict(count=count, idx=packed(indices, np.uint32), co=packed(coordinates, np.float32))

    def sheet(z):
        return [[x, y, z] for y in (-.5, 0, .5) for x in (-.5, .5)]

    faces = [[0, 1, 3], [0, 3, 2], [2, 3, 5], [2, 5, 4]]
    wall = mesh("Wall", sheet(0) + sheet(-.24), faces + [[i+6 for i in f] for f in faces])
    graph = dict(normal=[0, 0, 1], profile="zipper", mirror=dict(mode="center", x=0),
                 nodes=[[.18, -.3, 0, .012], [.18, .3, 0, .012]], edges=[[0, 1, [.18, -.1, 0], [.18, .1, 0]]])
    initial = ss.state(project, wall.name, "new")
    result = ss.save(project, dict(object=wall.name, strand=None, graph=graph,
                                   version=initial["version"], binding=initial["binding"]))
    out = bpy.data.objects[result["mesh"]]
    assert not sculpting.apply(project, wall.name, delta(12, range(6), sheet(.01)))["strandWarning"]
    assert abs(json.loads(out[ss.GRAPH])["nodes"][0][2] - .01) < 1e-6
    saved = (out[ss.GRAPH], out[ss.BINDING], out.data)
    raised = sheet(.32)
    for i in (2, 3):
        raised[i][1] += .05
    assert sculpting.apply(project, wall.name, delta(12, range(6), raised))["strandWarning"]
    assert (out[ss.GRAPH], out[ss.BINDING], out.data) == saved
    assert not ss.state(project, wall.name, result["strand"])["valid"]
    assert ss.state(project, wall.name, "new")["valid"]

    v = [[x, y, z] for z in (-.5, .5) for y in (-.5, .5) for x in (-.5, .5)]
    f = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [1, 3, 7, 5], [3, 2, 6, 7], [2, 0, 4, 6]]
    cube = mesh("Hollow", v + [[.8*t for t in p] for p in v], f + [[i+8 for i in face[::-1]] for face in f])
    base, active = cube.data, project.state["active"]
    change = delta(16, [0], [[-.47, -.5, -.5]])
    for resolution, error in [(512, ToolError), (48, OSError)]:
        with patch.object(rm, "checkpoint", side_effect=OSError("write failure")):
            try:
                rm.remesh(project, cube.name, change, resolution, False)
            except error:
                pass
            else:
                raise AssertionError("expected remesh failure")
        assert cube.data == base and len(base.vertices) == 16 and base.vertices[0].co.x == -.5
        assert project.state["active"] == active
    sculpting.apply(project, cube.name, delta(16, [1], [[.455, -.5, -.5]]))
    assert base.vertices[0].co.x == -.5 and abs(base.vertices[1].co.x - .455) < 1e-6
