# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Run with Blender --background --factory-startup --python-exit-code 1 --python tests/rig_native.py."""
import json
import sys
from pathlib import Path
import tempfile

import bpy

sys.path.insert(0, str(Path.cwd()))
from chisel_mcp.rig_studio import evaluate, KEY
from chisel_mcp.project import Project
from chisel_mcp.ops.owner import claim_scene


def joint(i, kind, x, parent, angle=0):
    return dict(id=f"j{i}", p=[x, 0, 0], kind=kind, size=30, axes='XYZ', color='arm',
                axis='Y', min=0, max=120, angles=[0,angle,0], parent=parent)


with tempfile.TemporaryDirectory() as path:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    project = Project(Path(path))
    claim_scene(project)
    nodes = [joint(1,"multi",0,None),joint(2,"hinge",1,"j1",45),joint(3,"target",2,"j2")]
    def run(action='preview', revision='', **kwargs):
        return evaluate(project,dict(action=action,nodes=nodes,revision=revision,**kwargs))
    from chisel_mcp.rig_graph import validate
    from copy import deepcopy
    cycle = [joint(1,"multi",0,"j2"), joint(2,"hinge",1,"j1")]
    try:
        validate(cycle)
        raise AssertionError("cycle accepted")
    except ValueError as err:
        assert "cycle" in str(err)
    # Two finger links with a second finger on the same wrist.
    hand = [joint(1,"multi",0,None), joint(2,"multi",1,"j1"), joint(3,"hinge",2,"j2",20),
            joint(4,"target",3,"j3"), joint(5,"target",1.4,"j2")]
    before = evaluate(project, dict(action="preview",nodes=deepcopy(hand),revision=""))
    after = evaluate(project, dict(action="preview",nodes=hand,revision="",goal=dict(id="j4",p=[2.2,0,-1])))
    for key in ("j1","j2","j5"):
        assert before["positions"][key] == after["positions"][key]
    assert before["positions"]["j4"] != after["positions"]["j4"]
    a = run()
    assert abs(a['positions']['j3'][2] + 2**-.5)<1e-5
    nodes[1]['max']=90
    assert run()['positions']==a['positions']
    nodes[0]['angles'][2]=90
    r=run()['positions']
    assert abs(r['j2'][1]-1)<1e-5 and abs(r['j3'][1]-1-2**-.5)<1e-5
    nodes[0]['angles'][2]=0
    ik=run(goal={'id':'j3','p':[1,0,-1]})
    print('IK',ik['positions'])
    assert abs(ik['positions']['j3'][2]+1)<.03
    assert not bpy.data.armatures and not bpy.data.objects
    sv=run('save')
    path2 = project.root / 'versions' / sv["version"] / 'scene.blend'
    print('SAVE', path2)
    from chisel_mcp.ops.projects import open_project_scene
    open_project_scene(project)
    saved=run('load')
    assert saved['positions']==ik['positions']
    run('save',saved['revision'])
    assert len(bpy.data.armatures)==1
    print('PASS native armature, pose, limits, IK, save/reopen')
