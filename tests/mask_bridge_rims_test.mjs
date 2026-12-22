// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { bridgePair, bridgeStamp, manualRims, rimFinder } from '../chisel_mcp/viewer/js/masks/bridgerims.js';
import { readGroups, groupIds } from '../chisel_mcp/viewer/js/masks/facegroups.js';
import { isolateGroups } from '../chisel_mcp/viewer/js/masks/groupview.js';
import { polygonResult } from '../chisel_mcp/viewer/js/masks/polygonplan.js';
import { incidence,validLinks,plane } from '../chisel_mcp/viewer/js/masks/polygeometry.js';

function handle(n,b=n) {
  const v=[], faces=[], groups=[];
  for (const [side,k] of [n,b].entries()) {
    const o=v.length;
    for (const radius of [.04,.08]) for (let i=0;i<k;i++) {
      const a=2*Math.PI*i/k;
      v.push({x:radius*Math.cos(a),y:radius*Math.sin(a),z:.04*side});
    }
    for (let i=0;i<k;i++) {
      const j=(i+1)%k, f=[o+i,o+j,o+j+k,o+i+k];
      faces.push(side?f.reverse():f);
      groups.push(side+1);
    }
  }
  if (n===b) for (let i=0;i<n;i++) {
    const j=(i+1)%n;
    faces.push([n+i,n+j,3*n+j,3*n+i]);groups.push(3);
  }
  const m={space:true,faces,v,mir:v.map((_,i)=>i)};
  readGroups(m,groups);return m;
}
for (const n of [4,8]) {
  const m=handle(n), stamp=bridgeStamp(m), find=rimFinder(m);
  const a=find('0,1'), b=find(2*n+','+(2*n+1));
  assert.equal(a.keys.size,n);assert.equal(b.keys.size,n);
  assert.equal(a,find('1,2'));
  assert.ok(bridgePair(m,a.keys,a.keys).error);
  const {plan}=bridgePair(m,a.keys,b.keys);
  assert.equal(plan.faces.length,n);
  const sel=manualRims(m,new Set([...a.keys,...b.keys]));
  assert.deepEqual(bridgePair(m,sel.first,sel.second).plan.faces,plan.faces);
  const {result}=polygonResult(m,plan);
  assert.equal(stamp,bridgeStamp(m));
  assert.deepEqual(groupIds(result).slice(0,3*n),groupIds(m));
  assert.equal(new Set(result.faces.map(f=>[...f].sort().join(','))).size,4*n);
  assert.ok(result.faces.every(f=>plane(f.map(i=>m.v[i]))?.fan));
  assert.ok([...incidence(result.faces).values()].every(e=>e.length===2&&e[0].a===e[1].b));
  assert.ok(validLinks(result.faces,new Set(m.mir)));
  isolateGroups(m,new Set([1]));
  assert.ok(rimFinder(m)('0,1').keys);
  assert.ok(rimFinder(m)(2*n+','+(2*n+1)).error);
  assert.ok(bridgePair(m,a.keys,b.keys).error);
  isolateGroups(m,null);
  m.edit_guard={groups:[2],edges:[]};
  assert.ok(bridgePair(m,a.keys,b.keys).error);
  m.edit_guard={groups:[],edges:[[0,n]]};
  assert.ok(rimFinder(m)('0,1').error);
  m.edit_guard=null;
  m.cutVerts=new Set([0]);assert.ok(rimFinder(m)('0,1').error);
  m.cutVerts.clear();m.v[1].z+=.04;
  assert.notEqual(stamp,bridgeStamp(m));
  assert.ok(bridgePair(m,a.keys,b.keys).error);
}
const m=handle(8,12), find=rimFinder(m);
assert.match(bridgePair(m,find('0,1').keys,find('16,17').keys).error,/gleich viele/);
const invalid=handle(4);
invalid.faces.push([0,1,4],[1,0,5]);  // three uses of edge 0–1
assert.ok(rimFinder(invalid)('1,2').error);
const fork=handle(4);fork.faces.push([0,10,11]);
assert.ok(rimFinder(fork)('0,1').error);
const banks=handle(4);
assert.equal(bridgePair(banks,new Set(['0,1']),new Set(['8,9'])).plan.faces.length,1);
console.log('Bridge: 4/4, 8/8, 8/12, same rim, manual, winding, guard, isolation, stale and branching OK');
