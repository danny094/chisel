# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run inside Blender: --python-exit-code 2 --python tests/mask_formrules_test.py -- <installed package>."""
from pathlib import Path
import sys
from mathutils import Vector

package = Path(sys.argv[-1]).resolve()
sys.path.insert(0, str(package.parent))
from chisel_mcp import mask_mesh
from chisel_mcp.mask_rules import checked_rules

v = [[x * .1, x * .02, z * .1] for z in range(4) for x in range(4)]
f = [[i, i+1, i+5, i+4] for i in [0,1,2,4,5,6,8,9,10]]
ring = [0,1,2,3,5,6,7,8]
cage = dict(verts=v, faces=f)
assert not checked_rules(None, f)
assert not any(mask_mesh._joined_cage([cage])[-1])
legacy = dict(cage, rigid=[0]*16, planes=[dict(o=[0,0,0], n=[-.2,1,0])])
assert all(mask_mesh._joined_cage([legacy])[-1])
rules = checked_rules(dict(free=[],planes=[ring],lines=[[0,4,8,12]]), f)
faces, lines = set(), set()
vs, fs, *_ = mask_mesh._joined_cage([dict(cage,form_rules=rules)], faces, lines)
assert faces == set(ring) and 4 not in faces and len(lines)==3
held = set()
out, quads, _, owners = mask_mesh._subdivide(vs,fs,.02,4,lines,held)
assert len(held) == 16 and len(owners)==len(quads)
assert all((out[i]-Vector((0,0,out[i].z))).length<1e-7 for i in held)
other = dict(cage, verts=[list(p) for p in v])
other["verts"][0][0] += .00001
try:
    mask_mesh._joined_cage([other,dict(cage,form_rules=rules)],set(),set())
except ValueError as exc:
    assert "welded" in str(exc)
else:
    raise AssertionError("Incompatible shared positions accepted")
print("FORM RULES OK: legacy, face membership, straight chain and welded boundary conflict")
