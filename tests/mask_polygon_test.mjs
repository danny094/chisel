// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import assert from 'node:assert/strict';
import { starters } from '../chisel_mcp/viewer/js/masks/startershapes.js';
import { readGroups,groupIds } from '../chisel_mcp/viewer/js/masks/facegroups.js';
import { polygonPlan,polygonResult } from '../chisel_mcp/viewer/js/masks/polygonplan.js';
import { incidence,validLinks } from '../chisel_mcp/viewer/js/masks/polygeometry.js';

function shape(key) {
  const {verts,faces,face_groups} = starters.get(key).make();
  const m={space:true,v:verts.map(([x,y,z])=>({x,y,z,clone(){return {...this}}})),faces,mir:verts.map((_,i)=>i)};
  readGroups(m,face_groups);
  return m;
}
function plan(m,key,ids) {
  const before=JSON.stringify([m,groupIds(m)]);
  const p=polygonPlan(key,m,{selected:new Set(ids),mode:key==='bridge'||key==='fill'?'e':'f'});
  assert.equal(JSON.stringify([m,groupIds(m)]),before);
  return p;
}
const output={};
function run(key,m,ids,name=key) {
  const p=plan(m,key,ids);
  assert.ok(p,key);
  const {result}=polygonResult(m,p);
  const {v,faces}=result;
  assert.ok(validLinks(faces,new Set(faces.flat())));
  for (const uses of incidence(faces).values()) assert.ok(uses.length<=2);
  const groups=groupIds(result);
  assert.deepEqual(groups.slice(0,faces.length-p.faces.length),groupIds(m).filter((_,i)=>!p.remove.has(i)));
  output[name]={verts:v.map(p=>[p.x,p.y,p.z]),faces,face_groups:groups,space:true};
  return result;
}

{
// Shared boundary of two groups. Only the selected patch may simplify.
function strip(){
 const v=[[0,0],[1,0],[2,0],[0,1],[1,1],[2,1],[0,-1],[2,-1],[4,0],[5,0],[6,0],[6,1],[4,1]].map(([x,y])=>({x,y,z:0}));
 const m={space:true,v,mir:v.map((_,i)=>i),faces:[[0,1,4,3],[1,2,5,4],[2,1,0,6,7],[8,9,10,11,12]]};
 readGroups(m,[2,2,7,12]);return m;
}
const vertices=(m,...ids)=>polygonPlan('dissolveVerts',m,{mode:'v',selected:new Set(ids)});
const simplify=m=>polygonPlan('dissolve',m,{mode:'f',selected:new Set([0,1])},{straight:true});
const sheet=strip();
assert.equal(vertices(sheet,1),null); // three-way junction before dissolving
assert.equal(vertices({...sheet,space:false},9),null);
assert.equal(vertices({...sheet,cutVerts:new Set([9])},9),null);
assert.equal(vertices({...sheet,mir:sheet.mir.map(i=>i===9?1:i===1?9:i)},9),null);
const plain=polygonResult(sheet,plan(sheet,'dissolve',[0,1])).result;
assert.equal(plain.v.length,13);
const plainShape={...plain,space:true};
const manual=polygonResult(plainShape,vertices(plainShape,1,4)).result;
const compacted=polygonResult(sheet,simplify(sheet)).result;
assert.deepEqual(compacted.faces,manual.faces);
assert.deepEqual(groupIds(compacted),[7,12,2]);
assert.equal(compacted.v.length,11);
assert.ok(compacted.v.includes(sheet.v[9])); // other straight edge untouched
assert.equal(incidence(compacted.faces).get('0,1').length,2);
assert.deepEqual(compacted.faces.map(f=>f.map(i=>sheet.v.indexOf(compacted.v[i]))),[[2,0,6,7],[8,9,10,11,12],[0,2,5,3]]);
const corner=strip();corner.v[4].y+=.001;
assert.ok(polygonResult(corner,simplify(corner)).result.v.includes(corner.v[4]));
const branch=strip();branch.v.push({x:1,y:2,z:0});branch.mir.push(13);branch.faces.push([3,4,13]);
assert.ok(polygonResult(branch,simplify(branch)).result.v.includes(branch.v[4]));
const target=strip();target.modifiers=[{type:'bevel',edges:[[0,1]],show:false}];
const safe=polygonResult(target,simplify(target)).result;
assert.ok(safe.v.includes(target.v[1]));assert.deepEqual(safe.modifiers[0].edges,[[0,1]]);
target.modifiers[0].edges=[[1,4]];assert.equal(simplify(target),null);
const cuts=strip();cuts.cutVerts=new Set([1,9]);
const protectedResult=polygonResult(cuts,simplify(cuts)).result;
assert.deepEqual([...protectedResult.cutVerts].map(i=>protectedResult.v[i]),[cuts.v[1],cuts.v[9]]);
assert.equal(vertices({...plainShape,form_rules:{free:[0],planes:[],lines:[]}},1),null);
assert.equal(vertices({...plainShape,modifiers:[{edges:[[1,2]],show:true}]},1),null);
assert.equal(vertices({...plainShape,faces:plain.faces.concat([[2,0,8]])},1),null);
const tri={...sheet,faces:[[0,1,3]]};assert.equal(vertices(tri,0),null);
assert.ok(vertices(sheet,8)); // explicit two-edge corner, unlike automatic simplification

}
const cube=shape('cube');
assert.equal(run('dissolve',cube,[0,1,2]).faces.at(-1).length,8);
assert.equal(run('dissolve',cube,[0,1,4,5],'block').v.length,97);
assert.equal(plan(cube,'dissolve',[0,2]),null);
assert.equal(plan(cube,'dissolve',[0,5]),null);
assert.equal(plan(cube,'dissolve',[0,16]),null);
assert.equal(plan(cube,'dissolve',[0,1,2,4,6,8,9,10]),null);
assert.equal(plan({...cube,mirror:true},'poke',[0]),null);
assert.equal(plan({...cube,space:false},'poke',[0]),null);
const poke=run('poke',cube,[0,16]);
assert.equal(poke.v.length,100);
assert.deepEqual(groupIds(poke).slice(-8),[1,1,1,1,2,2,2,2]);
for (const stack of ['1','0','11','01','1010']) {
  const pair=cube.faces[80].slice(0,2);
  const modifiers=Array.from(stack,c=>({type:'bevel',width:.001,segments:2,edges:[pair],show:c==='1'}));
  for (const op of ['poke','dissolve','stamp']) {
    const ids=[0,1,4,5], m={...cube,modifiers};
    const result=polygonResult(m,plan(m,op,ids)).result;
    assert.deepEqual(result.faces,polygonResult(cube,plan(cube,op,ids)).result.faces);
    assert.deepEqual(result.modifiers.map(r=>r.show),modifiers.map(r=>r.show));
    for (const mod of result.modifiers) assert.deepEqual(mod.edges[0].map(i=>result.v[i]),pair.map(i=>m.v[i]));
  }
}
const plane=shape('plane');
plane.faces=plane.faces.filter((_,i)=>i<4||i>=8);
const strip=['5,6','6,7','7,8','10,11','11,12','12,13'];
assert.equal(run('bridge',plane,strip).faces.length,15);
assert.equal(plan(plane,'bridge',strip.slice(0,5)),null);
assert.equal(plan(plane,'bridge',strip.slice(0,3)),null);
assert.equal(plan(shape('plane'),'bridge',strip),null);
// Single missing quad: both connectors already exist, but each has room for one neighbour.
const gap=shape('plane');
gap.faces.splice(5,1);
const banks=['6,7','11,12'], rim=banks.concat('6,11','7,12');
const joined=run('bridge',gap,banks,'gap');
const filled=run('fill',gap,rim);
for (const out of [joined,filled]) {
  assert.equal(out.faces.length,16);
  assert.equal(groupIds(out).at(-1),7);
  for (const id of rim) {
    const [a,b]=incidence(out.faces).get(id);
    assert.equal(a.a,b.b); assert.equal(a.b,b.a);
  }
}
// F also closes the unambiguous three-edge path using its existing fourth edge.
const partial = run('fill',gap,rim.slice(1));
assert.equal(partial.faces.length,16);
assert.deepEqual(new Set(partial.faces.at(-1)),new Set(filled.faces.at(-1)));
assert.equal(plan(gap,'fill',['0,1','1,6','5,6','0,5']),null);
const outer=[...incidence(shape('plane').faces)].filter(([,v])=>v.length===1).map(([k])=>k);
assert.equal(plan(shape('plane'),'fill',outer),null);
assert.equal(plan({...gap,space:false},'fill',rim),null);
gap.form_rules={free:[14],planes:[],lines:[]};
assert.deepEqual(polygonResult(gap,plan(gap,'fill',rim)).result.form_rules,gap.form_rules);
gap.form_rules.lines=[[6,11]];
assert.equal(plan(gap,'bridge',banks),null);
assert.equal(plan(gap,'fill',rim),null);
delete gap.form_rules;
for (const extra of [{mirror:true},{modifiers:[{type:'bevel',edges:[[0,1]],show:true}]},
    {mirror:true,modifiers:[{type:'bevel',edges:[[0,1]],show:false}]}]) {
  const m = {...gap,...extra,form_rules:{free:[14],planes:[],lines:[]}};
  const before=JSON.stringify(m), ids=groupIds(m);
  const {result}=polygonResult(m,plan(m,'fill',rim));
  assert.deepEqual(result.faces.slice(0,-1),gap.faces);
  assert.deepEqual(groupIds(result).slice(0,-1),ids);
  assert.deepEqual(result.mir,m.mir);
  assert.deepEqual(result.form_rules,m.form_rules);
  assert.equal(JSON.stringify(m),before);
  assert.ok(plan(m,'bridge',banks));
  assert.ok(plan(m,'fill',rim.slice(1)));
  m.rigid=m.v.map((_,i)=>i===0 ? 0 : -1);
  m.cutVerts=new Set([20]);
  assert.ok(plan(m,'fill',rim));
  assert.ok(plan({...m,smooth:{points:[20]}},'bridge',banks));
  assert.equal(plan({...m,smooth:{points:[6]}},'bridge',banks),null);
  m.cutVerts.add(11);
  assert.equal(plan(m,'fill',rim),null);
  m.cutVerts.clear();
  m.rigid[6]=0;
  assert.equal(plan(m,'fill',rim),null);
  m.rigid=null;
  m.form_rules.lines=[[6,11]];
  assert.equal(plan(m,'fill',rim),null);
}
const paired={...gap,mirror:true,mir:gap.mir.slice()};
paired.mir[6]=8;paired.mir[8]=6;
assert.equal(plan(paired,'bridge',banks),null);assert.equal(plan(paired,'fill',rim),null);
for(const op of ['bridge','fill']) {
  const ids=op==='fill'?rim:banks;
  assert.equal(polygonPlan(op,gap,{mode:'e',selected:new Set(ids),loose:new Set([20])}),null);
  assert.ok(plan({...gap,form_rules:{free:[1],planes:[],lines:[]}},op,ids));
  const a=17*Math.PI/180,b=29*Math.PI/180;
  const v=gap.v.map(({x,y})=>({x:x*Math.cos(b)+y*Math.sin(a)*Math.sin(b),
    y:y*Math.cos(a),z:-x*Math.sin(b)+y*Math.sin(a)*Math.cos(b)}));
  const round=p=>Object.fromEntries(Object.entries(p).map(([k,x])=>[k,Math.round(x*1e5)/1e5]));
  assert.deepEqual(plan({...gap,v:v.map(round)},op,ids),plan({...gap,v},op,ids));
  assert.ok(plan({...gap,v:v.map(round)},op,ids));
}
gap.v[6].z+=.01;
assert.equal(plan(gap,'fill',rim),null);
assert.equal(plan(gap,'bridge',banks),null);
const cap=shape('cylinder');
cap.faces.splice(64,1);
const capEdges=[...incidence(cap.faces)].filter(([,v])=>v.length===1).map(([k])=>k);
assert.equal(run('fill',cap,capEdges,'lid').faces.at(-1).length,16);
const cy=shape('cylinder'), loops=[];
for (let i=0;i<16;i++) for (const a of [16,32]) loops.push([a+i,a+(i+1)%16].sort((x,y)=>x-y).join(','));
assert.equal(plan(cy,'bridge',loops),null);
cy.faces.splice(16,16);
assert.equal(run('bridge',cy,loops,'hoops').faces.length,66);
const patch=[0,1,4,5];
for (const shapeName of ['circle','rounded']) for (const hole of [false,true]) {
  const sel={mode:'f',selected:new Set(patch)};
  const opts={shape:shapeName,hole};
  const p=polygonPlan('stamp',cube,sel,opts);
  assert.ok(p && p.inner.length>=32);
  const {result}=polygonResult(cube,p);
  assert.equal([...incidence(result.faces).values()].filter(es=>es.length===1).length,hole?p.inner.length:0);
  assert.ok(validLinks(result.faces,new Set(result.faces.flat())));
  assert.deepEqual(groupIds(result).slice(0,92),groupIds(cube).filter((_,i)=>!patch.includes(i)));
  const bottom=result.faces.filter(f=>f.every(i=>result.v[i].z===-.05));
  assert.equal(bottom.length,16);
  const verts=result.v.map(v=>[v.x,v.y,v.z]);
  output[shapeName+(hole?'Hole':'Cut')]={verts,faces:result.faces,face_groups:groupIds(result),space:true};
}
assert.equal(plan(cube,'stamp',[0,16]),null);
assert.equal(plan(cube,'stamp',[0,2]),null);
assert.ok(plan(cube,'stamp',[2]));
const tiny=shape('cube');
tiny.v.forEach(p=>{p.x/=100;p.y/=100;p.z/=100});
assert.equal(plan(tiny,'stamp',[2]),null);
for (let size=20;size<=85;size++) for (const shape of ['circle','rounded']) {
  const p=polygonPlan('stamp',cube,{mode:'f',selected:new Set(patch)},{size,shape});
  assert.ok(p);
  const a=poly=>poly.reduce((s,[x,y],i)=>{
    const [u,v]=poly[(i+1)%poly.length];
    return s+(x*v-y*u)/2;
  },0);
  const vs=cube.v.concat(p.points);
  const total=p.faces.reduce((s,f)=>s+a(f.map(i=>[vs[i].x,vs[i].y])),0);
  assert.ok(Math.abs(total-.05*.05)<1e-12);
}
// Unrelated rules survive face deletion and compaction of a stamp's interior vertex.
const ruled=shape('plane');
ruled.form_rules={free:[8,11],planes:[[10,14]],lines:[[20,21,22]]};
for (const op of ['poke','stamp']) {
  for (const bad of [[8],[0,8],[10],[12]]) assert.equal(plan(ruled,op,bad),null);
  for (const extra of [{space:false},{mirror:true},{smooth:{}},{cutVerts:new Set([0])}])
    assert.equal(plan({...ruled,...extra},op,[0]),null);
  const sel={mode:'f',selected:new Set(patch)};
  for (const hole of [false,true]) {
    const action=polygonPlan(op,ruled,sel,{hole});
    const {result:r}=polygonResult(ruled,action);
    assert.deepEqual(r.form_rules.free,[4,7]);
    assert.deepEqual(r.form_rules.planes,[[6,10]]);
    assert.deepEqual(r.form_rules.lines,op==='stamp'?[[19,20,21]]:[[20,21,22]]);
    const coords=(m,f)=>m.faces[f].map(i=>m.v[i]);
    for (const i of [8,11,10,14]) assert.deepEqual(coords(r,i-4),coords(ruled,i));
    assert.deepEqual(r.form_rules.lines[0].map(i=>r.v[i]),ruled.form_rules.lines[0].map(i=>ruled.v[i]));
    assert.deepEqual(ruled.form_rules,{free:[8,11],planes:[[10,14]],lines:[[20,21,22]]});
    assert.ok(validLinks(r.faces,new Set(r.faces.flat())));
  }
}
assert.equal(plan(ruled,'dissolve',[0,1]),null);
const bent=shape('plane');
bent.v[0].z+=.01;
assert.equal(plan(bent,'stamp',[0]),null);
assert.equal(plan(bent,'poke',[0]),null);
if (process.argv.includes('--data')) console.log(JSON.stringify(output));
else console.log('POLYGON OK: dissolve strip/block, poke groups, open and cyclic bridge, invalid selections');
