// SPDX-License-Identifier: AGPL-3.0-or-later
// Run from repository root with node tests/sculpt_multiple_masks_test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const read = name => readFileSync('chisel_mcp/viewer/js/sculpt/'+name+'.js','utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const THREE = await import('data:text/javascript;base64,'+
  readFileSync('chisel_mcp/viewer/vendor/three/build/three.module.min.js').toString('base64'));
const {installMasks,isolate,encodeWeights,mirroredDab,neighbours,fixedBase,fixedSegment,gather,moveGrab} =
  runInNewContext(['brushmask','mask-surface','brushes','fixed-crease'].map(read).join('\n')+
    ';({installMasks,isolate,encodeWeights,mirroredDab,neighbours,fixedBase,fixedSegment,gather,moveGrab})',
    {THREE,atob,btoa});
const geo = new THREE.BufferGeometry();
const pos = new Float32Array([1,0,0,2,0,0,1,1,0,-1,0,0,-2,0,0,-1,1,0]);
const nrm = Float32Array.from(pos,(_,i)=>i%3===2?1:0);
geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
geo.setIndex([0,1,2,3,5,4]);
const sm = {obj:'part',mesh:new THREE.Mesh(geo),count:6,pos,nrm,tris:geo.index.array};
const masks = ['A','B'].map(id=>({id,enabled:true,visible:false}));
const layers = {A:[1,.25,.25,0,0,0], B:[0,.6,.6,1,0,0]};
const combined = [1,.6,.6,1,0,0];
for (const active of ['A','B']) {
  const data = {parts:{part:{active,masks}},weights:encodeWeights(layers[active]),
    protection:encodeWeights(combined)};
  installMasks(sm,data);
  assert.equal(sm.mask.tint.visible,false);
  assert.equal(encodeWeights(sm.mask.bits),data.weights);
  assert.equal(encodeWeights(sm.effectLocks),data.protection);
}
const before=pos.slice(), centre=[1,0,0], locks=sm.effectLocks;
const verify = () => {
  assert.deepEqual(pos.slice(0,3),before.slice(0,3));
  assert.deepEqual(pos.slice(9,12),before.slice(9,12));
  assert.notDeepEqual(pos,before);
  pos.set(before);
};
mirroredDab('draw',pos,nrm,centre,3,.5,false,neighbours(sm.tris,6),null,null,locks);
verify();
fixedSegment(sm,{base:fixedBase(sm,()=>null),previous:new Map(),r:3,strength:.5,mirror:true},centre);
verify();
const grab=gather(pos,centre,4,null,null,locks);
moveGrab(pos,grab,Float32Array.from(grab.idx.flatMap(i=>[...pos.slice(i*3,i*3+3)])),[1,0,0],1);
verify();
const native=new Float32Array([0,.375,.875,0,.25,1]);
sm.native={mesh:sm.mesh,count:6};
const {protection}=runInNewContext(read('brushmask')+';({protection})',{THREE});
protection(sm.native,native);
installMasks(sm,{parts:{part:{active:'A',masks}},weights:encodeWeights(layers.A),
  protection:encodeWeights(combined)},true);
assert.deepEqual([...sm.effectLocks],[1,Math.fround(.6),.875,1,1,1]);
assert.deepEqual([...sm.mesh.geometry.index.array],[0,1,2]);
isolate(sm,false);
assert.deepEqual([...sm.effectLocks],[1,Math.fround(.6),.875,1,.25,1]);
assert.equal(encodeWeights(sm.mask.bits),encodeWeights(layers.A));
console.log('PASS simultaneous protection, native max, active tint, isolation, mirror, fixed crease and grab');
