// SPDX-License-Identifier: AGPL-3.0-or-later
// Repeat a groove, lift inside it, extend and undo. The original vertices
// are the reference for depth and tangential pull in the whole series.
import assert from 'node:assert/strict';
import { fixedBase, fixedSegment, restoreCoverage } from '../chisel_mcp/viewer/js/sculpt/fixed-crease.js';
import { vertexTris, allNormals } from '../chisel_mcp/viewer/js/sculpt/normals.js';

function sample(furrow) {
  const coords = [], tris = [];
  for (let j = 0; j < 81; j++) {
    const z = (j - 40) / 160;
    const y = furrow ? .035 * Math.exp(-((z / .025) ** 2)) : 0;
    for (let i = 0; i < 81; i++) {
      const k = j * 81 + i;
      coords.push((i - 40) / 160, y, z);
      if (i && j) tris.push(k-82, k-81, k, k-82, k, k-1);
    }
  }
  const pos = Float32Array.from(coords), nrm = new Float32Array(pos.length);
  allNormals(pos, tris, new Float32Array(tris.length), nrm, vertexTris(tris, pos.length / 3));
  return { pos, nrm };
}

const mid = 40 * 81 + 40;
for (const furrow of [false, true]) for (const ridge of [false, true]) {
  const mesh = sample(furrow), base = fixedBase(mesh, () => null);
  const { pos } = mesh;
  const line = (a, b, mirror = false) => {
    const before = pos.slice();
    const path = { base, r: .0607, strength: .5, mirror, ridge, previous: new Map() };
    base.history.set(before, path.previous);
    for (let i = 0; i <= 8; i++) fixedSegment(mesh, path, [a + (b-a)*i/8, base.rest[3*mid+1], 0]);
    return before;
  };
  const depth = i => (pos[3*i+1] - base.rest[3*i+1]) * (ridge ? -1 : 1);
  const first = line(-.0275, .0275, true), once = pos.slice();
  for (let i = 1; i < 5; i++) line(-.0275, .0275, true);
  assert.deepEqual(pos, once);
  assert.ok(depth(mid) > .005 && depth(mid) < .0052);
  assert.ok(pos[3*(mid+162)+2] < base.rest[3*(mid+162)+2]);
  assert.ok(restoreCoverage(base, first));
  pos.set(first);
  assert.ok(!base.score.some(Boolean));
  line(-.15, .025);
  const saved = base.score.slice(), previous = line(-.08, .15);
  for (let row = 0; row < 81; row++) {
    const i = 3 * (row * 81 + 40);
    assert.deepEqual(pos.slice(i,i+3), previous.slice(i,i+3));
  }
  assert.ok(Math.abs(depth(mid) - depth(mid+16)) < 1e-6 && depth(mid+16) > .005);
  assert.ok(restoreCoverage(base, previous));
  assert.deepEqual(base.score, saved);
}
console.log('Sculpt fixed crease: mirror, pull, extension, depth and undo OK');

// Repeat an off-phase stroke on a curved surface, in both directions.
// The established interval is more than a brush radius from either cap.
for (const mirror of [false,true]) for(const direction of [-1,1]) {
  const m=sample(false);
  for(let i=0;i<m.pos.length;i+=3)m.pos[i+1]=.5*m.pos[i]**2;
  const base=fixedBase(m,()=>null);
  const path=(a,b,z=0)=>{
    const prev=m.pos.slice(), p={base,r:.036,strength:.4,mirror,ridge:false,previous:new Map()};
    base.history.set(prev,p.previous);
    function at(x){fixedSegment(m,p,[x*direction,.5*x*x,z]);}
    for(let x=a;x<b;x+=.0054)at(x);
    at(b);
    return prev;
  };
  const start=path(0,.158), first=m.pos.slice();
  for (const d of [.045,.047,.048,.049,.054]){
    const before=path(d,.22);
    let added=0;
    for(let k=0;k<m.pos.length;k+=3) {
      const x=Math.abs(base.rest[k]);
      if (x>.094 && x<.12) assert.deepEqual(m.pos.slice(k,k+3),first.slice(k,k+3));
      if (x>.20 && m.pos[k+1]!==first[k+1]) added++;
    }
    assert.ok(added>0);
    assert.ok(restoreCoverage(base,before)); m.pos.set(before);
    assert.deepEqual(m.pos,first);
  }
  const adjacent=path(0,.158,.055);
  assert.ok(m.pos.some((v,i)=>v!==first[i]&&base.rest[i-i%3+2]>.045));
  assert.ok(restoreCoverage(base,adjacent));m.pos.set(adjacent);
  assert.ok(restoreCoverage(base,start));m.pos.set(start);
  assert.ok(!base.owner.some(Boolean));
  path(0,.158);
  assert.deepEqual(m.pos,first);
}
console.log('Off-phase resume, reverse, neighbor, undo and replay OK');
