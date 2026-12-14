// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import assert from 'node:assert/strict';
import { starterCube, readGroups, groupIds } from '../chisel_mcp/viewer/js/masks/facegroups.js';
import { screwPlan } from '../chisel_mcp/viewer/js/masks/screwplan.js';
import { incidence, validLinks, chains, cross, delta, length, dot } from '../chisel_mcp/viewer/js/masks/polygeometry.js';

class V {
  constructor(x,y,z){Object.assign(this,{x,y,z});}
  clone(){return new V(this.x,this.y,this.z);}
  copy(p){return Object.assign(this,p);}
  addScaledVector(p,d){for(const key of ['x','y','z'])this[key]+=p[key]*d;return this;}
}
const src=starterCube(), m={space:true,faces:src.faces,v:src.verts.map(p=>new V(...p)),
  mir:src.verts.map((_,i)=>i),form_rules:{planes:[],lines:[],free:[80]}};
readGroups(m,src.face_groups);
const original=JSON.stringify(m);
const call=(ids,opts={},mesh=m)=>screwPlan(mesh,{mode:'f',selected:new Set(ids)},
  {shaft:8,head:14,length:16,...opts});
const rims=faces=>chains([...incidence(faces).values()].flatMap(a=>{
  assert.ok(a.length===1 || (a.length===2 && a[0].a===a[1].b));
  return a.length===1?a:[];
}));
const block=[5,6,9,10];
const row={row:true,count:3,pitch:16};
function check(ids,opts={}) {
  const {result,parts}=call(ids,opts);
  const edges=rims(result.faces);
  assert.equal(edges.length,opts.count || 1);
  assert.equal(parts.length,edges.length);
  assert.ok(validLinks(result.faces,new Set(result.faces.flat())));
  assert.deepEqual(result.faces[result.form_rules.free[0]].map(i=>result.v[i]),m.faces[80].map(i=>m.v[i]));
  assert.deepEqual(groupIds(result).slice(0,96-ids.length),src.face_groups.filter((_,i)=>!ids.includes(i)));
  for (const rim of edges) assert.ok(rim.length===33 && rim[0]===rim.at(-1));
  for (const part of parts) {
    assert.equal(rims(part.faces).length,0);
    assert.ok(validLinks(part.faces,new Set(part.faces.flat())));
    const ring=part.v.slice(32,64);
    assert.ok(edges.some(rim=>ring.every(p=>rim.some(i=>length(delta(result.v[i],p))<1e-9))));
    assert.ok(Math.abs(length(delta(ring[0],ring[16]))-.008)<1e-9);
    assert.ok(Math.abs(length(delta(part.v[0],ring[0]))-.016)<1e-9);
    const a=part.v[0],b=part.v[1],c=part.v[33];
    assert.ok(dot(cross(delta(b,a),delta(c,a)),delta(ring[0],ring[16]))>0);
  }
  assert.equal(JSON.stringify(m),original);
}
for (let i=0;i<96;i++)if (i!==80) check([i]);
for(const stack of ['1','0','11','01','1010']){
  const pair=m.faces[80].slice(0,2);
  const modifiers=Array.from(stack,c=>({type:'bevel',edges:[pair],width:.001,segments:1,show:c==='1'}));
  const {result}=call(block,row,{...m,modifiers});
  assert.deepEqual(result.modifiers.map(r=>r.show),modifiers.map(r=>r.show));
  for(const mod of result.modifiers)
    assert.deepEqual(mod.edges[0].map(i=>result.v[i]),pair.map(i=>m.v[i]));
}
check(block);check(block,row);check(block,{...row,axis:'V'});
check([0,1,2,3],{...row,pitch:32});
assert.throws(()=>call([0,5]),/ebene/);
assert.throws(()=>call([80]),/Formregel/);
assert.throws(()=>call([0,1,16]),/ebene/);
assert.throws(()=>call([1],{}, {...m,space:false}),/ebene/);
assert.throws(()=>call(block,{...row,pitch:12}),/eng/);
assert.throws(()=>call(block,{...row,pitch:32}),/Platz/);
assert.equal(JSON.stringify(m),original);
console.log('95 faces, 2x2, U/V rows, border and shank match, protected and invalid patches OK');
