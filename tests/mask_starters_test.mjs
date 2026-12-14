// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import {strict as assert} from 'node:assert';
import {starters} from '../chisel_mcp/viewer/js/masks/startershapes.js';

for (const [key, nv, nf, boundary, groupCount, subdivide=true] of [
  ['cube',8,6,0,6,false], ['plane',4,1,4,1,false], ['cylinder',32,18,0,3,false],
  ['cube',98,96,0,6], ['plane',25,16,16,1], ['cylinder',80,66,0,3],
]) {
  const shape=starters.get(key);
  const result=shape.make(subdivide);
  if (subdivide) assert.deepEqual(result,shape.make());
  const {verts,faces,face_groups,space} = result;
  assert.equal(new Set(verts.map(v=>v.join(','))).size,nv);
  assert.equal(new Set(faces.flat()).size,nv);
  if (key==='cylinder') {
    assert.deepEqual(faces.slice(-2).map(f=>f.length),[16,16]);
    assert.deepEqual(face_groups,[...Array(nf-2).fill(3),1,2]);
    assert.ok(faces.slice(0,-2).every(f=>f.length===4));
  } else {
    assert.ok(faces.every(f=>f.length===4));
    assert.deepEqual(face_groups,faces.map((_,i)=>1+Math.floor(i/(subdivide?16:1))));
  }
  assert.ok(space);
  assert.equal(verts.length,nv);
  assert.equal(faces.length,nf);
  assert.equal(face_groups.length,nf);
  assert.equal(new Set(face_groups).size,groupCount);
  const edges = new Set();
  for (const f of faces) {
    assert.equal(new Set(f).size,f.length);
    assert.ok(f.every(i=>Number.isInteger(i) && i>=0 && i<nv));
    const normal = [0,0,0];
    for (const [i,a] of f.entries()) {
      const b=f[(i+1)%f.length];
      assert.ok(!edges.has(a+','+b));
      edges.add(a+','+b);
      for (const j of [0,1,2]) {
        const k=(j+1)%3, l=(j+2)%3;
        normal[j]+=verts[a][k]*verts[b][l]-verts[a][l]*verts[b][k];
      }
    }
    assert.ok(key==='plane' ? normal[2]>0 : normal.reduce((s,x,i)=>s+x*verts[f[0]][i],0)>0);
  }
  assert.equal([...edges].filter(e=>!edges.has(e.split(',').reverse().join(','))).length,boundary);
  for (const j of [0,1,2]) {
    const col=verts.map(p=>p[j]);
    assert.equal(Math.max(...col)-Math.min(...col),key==='plane' && j===2 ? 0 : .1);
    assert.ok(Math.abs(Math.min(...col)+Math.max(...col))<1e-12);
  }
  console.log(key,nv,nf,boundary,groupCount,'OK');
}
