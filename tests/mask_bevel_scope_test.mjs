// SPDX-License-Identifier: AGPL-3.0-or-later
// Mapping from a Blender 5.3.1 bevel of the front upper edge of a 100 mm
// cube plus a disconnected quad. Point identity suffices for this mapping test.
import assert from 'node:assert/strict';
import {bevelScope,matchesBevel,rowInScope} from '../chisel_mcp/viewer/js/masks/bevelscope.js';
import {readGroups} from '../chisel_mcp/viewer/js/masks/facegroups.js';
import {isolateGroups} from '../chisel_mcp/viewer/js/masks/groupview.js';
import {bevelTargets,preserveBevel} from '../chisel_mcp/viewer/js/masks/editguard.js';

class Point {
  constructor(x) { this.x=x; this.y=this.z=0; }
  distanceToSquared(p) {return (p.x-this.x)**2;}
  copy(p) {this.x=p.x;}
}
const m={
  v:Array.from({length:12},(_,i)=>new Point(i)),
  faces:[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7],[8,9,10,11]],
  face_groups:[2,1,3,4,5,6,7],edit_guard:{groups:[5],edges:[]}
};
const r={
  faces:[[0,3,2,1],[2,3,5,4],[6,7,8,9],[10,15,17,12],[12,17,16,13],[13,16,14,11],
    [3,0,10,12,13,11,5],[11,14,4,5],[0,1,15,10],[1,2,4,14,16,17,15]],
  v:[0,1,2,3,6,7,8,9,10,11,12,13,14,15,16,17,18,19].map(x=>new Point(x)),
  vmap:[0,1,2,3,null,null,4,5,6,7,8,9],fmap:[0,7,8,9,1,6,2],
  face_groups:[2,5,7,8,8,8,6,1,3,4],bevel_faces:[3,4,5],ambiguous_v:[],ambiguous_f:[]
};
const row={edges:[[4,5]]};
for (const mesh of [m,r]) readGroups(mesh,mesh.face_groups);
assert.equal(bevelScope(m,r,[row]),null);
isolateGroups(m,new Set([1]));
assert.deepEqual([...bevelTargets(m,new Set(['4,5','6,7','8,9']))],['4,5']);
assert.ok(!rowInScope(m,{edges:[[4,5],[8,9]]}));
const a=bevelScope(m,r,[row]);
assert.deepEqual(a.dim,new Set([6,8,9]));
assert.deepEqual(a.visible,new Set([3,4,5,7]));
assert.ok(preserveBevel(m,r));
assert.ok(matchesBevel({...r,isolation:m.isolation},m,{result:r,row}));
isolateGroups(m,new Set([1,3,4,6]));
assert.equal(bevelScope(m,r,[row]).dim.size,0);
assert.equal(bevelScope(m,{...r,ambiguous_f:[6]},[row]),null);
r.v[6].x+=.01;
assert.equal(bevelScope(m,r,[row]),null);
r.v[6].x=8;
r.faces[2].reverse();
assert.equal(bevelScope(m,r,[row]),null);
r.v[4].x++;
assert.equal(preserveBevel(m,r),false);
console.log('Isolated bevel mapping, neighbour visibility, guard and unrelated island OK');
