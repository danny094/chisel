// SPDX-License-Identifier: AGPL-3.0-or-later
import { createProfiles } from '../chisel_mcp/viewer/js/sculpt/profiles.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const read = name=>readFileSync('chisel_mcp/viewer/js/sculpt/'+name+'.js','utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const {BRUSHES,dab,mirroredDab,gather,moveGrabs,neighbours,paintProtection,invertProtection}=runInNewContext(
  read('brushes')+read('brushmask')+';({BRUSHES,dab,mirroredDab,gather,moveGrabs,neighbours,paintProtection,invertProtection})');
const sm={mask:{bits:new Uint8Array(4),attr:{},tint:{visible:false}}};
paintProtection(sm,[0,1],1);
const bits=sm.mask.bits;
const same = (a,b)=>assert.deepEqual(Array.from(a),b);
same(bits,[1,1,0,0]);invertProtection(sm);same(bits,[0,0,1,1]);invertProtection(sm);
const nb=neighbours([0,1,2,0,2,3],4);
for (const {id} of BRUSHES) {
  const pos=new Float32Array([0,0,0,.1,0,0,.1,.1,.03,0,.1,0]);
  const nrm=new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1]);
  const before=Array.from(pos);
  const centre=[0,.04,0];
  if (id==='move') {
    const grab=gather(pos,centre,1,null,bits);
    same(grab.idx,[2,3]);
    const base=pos.slice(6);
    moveGrabs(pos,[{grab,base,delta:[.01,0,0]}],1);
  } else {
    const moved=dab(id,pos,nrm,centre,1,.2,false,nb,[0,1,2,3],bits);
    same(moved,[2,3]);
  }
  same(pos.slice(0,6),before.slice(0,6));
  assert.notDeepEqual(Array.from(pos.slice(6)),before.slice(6),id);
}
paintProtection(sm,[1],0);same(bits,[1,0,0,0]);
const historyMesh={pos:new Float32Array([.1,.2,0]),mask:sm.mask};
const {pushUndo,undo,sc}=runInNewContext(read('state')+';({pushUndo,undo,sc})',
  {createProfiles,sm:historyMesh,refresh(){},protection:m=>m.mask});
const original=historyMesh.pos.slice();
pushUndo(true);bits.fill(1);pushUndo();historyMesh.pos[1]=.8;sc.dirty=true;
assert.ok(undo());same(historyMesh.pos,Array.from(original));assert.equal(sc.dirty,false);
assert.ok(undo());same(bits,[1,0,0,0]);assert.equal(sm.mask.tint.visible,false);
console.log('Sculpt: hidden mask, invert, Alt release, all eight brush paths OK');

// Native weights attenuate the result once, including nonlinear falloffs,
// overlapping mirror footprints and the two-grab blend.
for (const {id} of BRUSHES) {
  const initial=new Float32Array([0,0,0,.1,0,0,.1,.1,.03,0,.1,0]);
  const normals=new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1]);
  const run=(amount)=>{
    const pos=initial.slice(), native=new Float32Array(4).fill(amount);
    if (id==='move') {
      const pulls=[-.06,.06].map(x=>({
        grab:gather(pos,[x,.04,0],1,null,null,native),base:initial,delta:[x,.1,.2]
      }));
      moveGrabs(pos,pulls,.5);
    } else mirroredDab(id,pos,normals,[.06,.04,0],1,.5,false,nb,null,null,native);
    return pos;
  };
  const full=run(0);
  assert.notDeepEqual(initial,full,id);
  for (const amount of [.25,.5,.75,1]) {
    const pos=run(amount);
    full.forEach((v,i)=>assert.ok(Math.abs(pos[i]-initial[i]-(v-initial[i])*(1-amount))<3e-8,id));
  }
}
console.log('Sculpt: native mask fractions on all brush paths OK');
