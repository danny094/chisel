# SPDX-License-Identifier: AGPL-3.0-or-later
"""Isolated project exercise for the same transaction used by the viewer."""
import sys
import tempfile
import types
from pathlib import Path
from unittest.mock import patch

pkg = types.ModuleType("chisel_mcp")
pkg.__path__ = [str(Path(__file__).resolve().parents[1] / "chisel_mcp")]
sys.modules[pkg.__name__] = pkg
from chisel_mcp.project import Project
from chisel_mcp.mask_preset import replace_patch


def check(disconnected):
    with tempfile.TemporaryDirectory() as root:
        p = Project(root)
        fid = p.add_folder("Frame", [0, 0, 0])["id"]
        verts = [[x, y, 0] for x in range(5) for y in range(2)]
        faces = [[a,a+2,a+3,a+1] for a in ([0,4,6] if disconnected else [0,2,4,6])]
        ids = [1]+[3]*(len(faces)-2)+[5]
        part = p.add_mask(fid, "Frame", "#d0d0d0", verts, faces, space=True, face_groups=ids,
                          object_origin=[.2,.1,.3], object_rotation=[0,0,1,0],
                          form_rules={"free":[0,1]}, cut_verts=[8])
        part = p.update_mask(part["id"], {"edit_guard":{"edges":[[8,9]],"groups":[5]}})
        body = dict(target=part["id"], revision=part["changed"], group=1)
        old = p.state_file.read_bytes()
        for g in [0,3,5,99]:
            try:
                replace_patch(p,dict(body,group=g))
                raise AssertionError("invalid or protected split")
            except ValueError:
                assert old == p.state_file.read_bytes()
        with patch.object(p,"_save",side_effect=OSError("test")):
            try:
                replace_patch(p,body)
                raise AssertionError("missing rollback")
            except OSError:
                assert old == p.state_file.read_bytes() and len(p.masks()) == 1
        result = replace_patch(p,body)
        a,b = Project(root).masks()
        assert a["face_groups"]==ids[1:] and b["face_groups"]==[1]
        assert a["verts"][a["cut_verts"][0]]==verts[8]
        assert a["form_rules"]["free"]==b["form_rules"]["free"]==[0]
        assert a["object_origin"]==b["object_origin"] and a["object_rotation"]==b["object_rotation"]
        assert sum(len(o["verts"]) for o in (a,b))==len(verts)+(0 if disconnected else 2)
        assert [[o["verts"][v] for v in f] for o in (b,a) for f in o["faces"]]==[[verts[v] for v in f] for f in faces]
        assert a["edit_guard"]["groups"]==[5]
        undo=replace_patch(p,dict(target=a["id"],revision=a["changed"],step=result["step"]))
        assert undo["mask"]["faces"]==faces and len(p.masks())==1
        redo=replace_patch(p,dict(target=a["id"],revision=undo["mask"]["changed"],step=undo["step"]))
        assert len(p.masks())==2 and redo["added"][0]["id"]==b["id"]
        p.update_mask(b["id"],{"name":"Edited"})
        try:
            replace_patch(p,dict(target=a["id"],revision=redo["mask"]["changed"],step=redo["step"]))
            raise AssertionError("Stale undo removed edited part")
        except ValueError:
            assert len(p.masks())==2


for disconnected in (False,True):
    check(disconnected)
print("Separation: adjacent/disconnected, pivot, guard, form rules, rollback, reopen and history OK")
