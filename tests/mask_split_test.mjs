// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { planSplit, splitBanks, weldCell } from '../chisel_mcp/viewer/js/masks/split.js';
import { edgeKey } from '../chisel_mcp/viewer/js/masks/selectpath.js';

const m = { v: [], faces: [], mir: [], rigid: [] };
for (let y = 0; y < 4; y++) for (let x = 0; x < 5; x++) {
  m.mir.push(m.v.length);
  m.v.push({ x, y, z: 0, clone() { return { ...this }; } });
  m.rigid.push(x);
  if (x < 4 && y < 3) { const i = 5*y+x; m.faces.push([i,i+1,i+6,i+5]); }
}
function plan(keys, others = []) {
  const edges = new Map();
  m.faces.forEach((f, i) => f.forEach((a, k) => {
    const key = edgeKey(a, f[(k+1)%f.length]);
    if (!edges.has(key)) edges.set(key, []);
    edges.get(key).push(i);
  }));
  return planSplit(m, new Set(keys), edges, others);
}
const path = ['2,7','7,12','12,17'];
const original = JSON.stringify(m);
for (const invalid of [[], ['0,1'], ['7,12'], ['2,7','12,17'], [...path,'6,7'], ['6,7','7,12','11,12','6,11']]) {
  assert.throws(() => plan(invalid));
}
assert.throws(() => plan(path, [{v:[m.v[7]]}]), /anderen Maske/);
m.mirror = true; assert.throws(() => plan(path), /ungespiegelte/); delete m.mirror;
m.faces.push([2,7,9]); assert.throws(() => plan(path)); m.faces.pop();
m.faces.push([7,0,19]); assert.throws(() => plan(path)); m.faces.pop();
assert.equal(JSON.stringify(m), original);
splitBanks(m, plan(path));
assert.equal(m.v.length, 24);
assert.deepEqual([...m.cutVerts].sort((a,b)=>a-b),[2,7,12,17,20,21,22,23]);
for (let i=0;i<4;i++) {
  const original=2+5*i, copy=20+i;
  assert.notEqual(m.v[original],m.v[copy]);
  assert.equal(weldCell(m.v[original]),weldCell(m.v[copy]));
  assert.equal(m.rigid[original],m.rigid[copy]);
  assert.equal(m.mir[copy],copy);
}
console.log('MASK SPLIT OK');
