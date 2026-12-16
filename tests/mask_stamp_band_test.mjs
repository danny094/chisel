// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import {stamp} from '../chisel_mcp/viewer/js/masks/polystamp.js';
import {readGroups} from '../chisel_mcp/viewer/js/masks/facegroups.js';
import {incidence,validLinks} from '../chisel_mcp/viewer/js/masks/polygeometry.js';

function patch(n,indented=false) {
  const v=Array.from({length:n},(_,i)=>{
    const r=indented && i%2 ? .028 : .05, angle=i*2*Math.PI/n;
    return {x:r*Math.cos(angle),y:r*Math.sin(angle),z:0};
  });
  const m={v,faces:[v.map((_,i)=>i)]};
  readGroups(m,[7]);
  return m;
}

for (const [n,indented] of [[4,false],[10,true],[63,false]]) {
  const m=patch(n,indented);
  for (const shape of ['circle','rounded']) {
    const selected=new Set([0]);
    const cut=stamp(m,selected,{shape,hole:false});
    const hole=stamp(m,selected,{shape,hole:true});
    assert.ok(cut && hole);
    assert.deepEqual(hole.points,cut.points);
    const rim=hole.points.map((_,i)=>n+i);
    assert.deepEqual(cut.faces.at(-1),rim);
    assert.ok(cut.faces.slice(0,-1).every(f=>f.length===3));
    if (n===4 && shape==='circle') assert.equal(hole.faces.length,2);
    if (n===63) assert.deepEqual(hole.faces,cut.faces.slice(0,-1));
    assert.ok(hole.groups.every(g=>g===7));
    assert.ok(hole.faces.every(f=>f.length<=64 && new Set(f).size===f.length));
    assert.ok(validLinks(hole.faces,new Set(hole.faces.flat())));
    const boundaryEdges=f=>[...incidence(f)].filter(([,u])=>u.length===1).map(([id])=>id).sort();
    assert.deepEqual(boundaryEdges(hole.faces),boundaryEdges([m.faces[0],rim]));
  }
}
