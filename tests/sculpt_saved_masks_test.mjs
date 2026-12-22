// SPDX-License-Identifier: AGPL-3.0-or-later
// Run from repository root with node tests/sculpt_saved_masks_test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const read = name => readFileSync('chisel_mcp/viewer/js/sculpt/'+name+'.js','utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const THREE = await import('data:text/javascript;base64,'+
  readFileSync('chisel_mcp/viewer/vendor/three/build/three.module.min.js').toString('base64'));
const {protection,installMasks,isolate,encodeWeights,gather,mirroredDab,neighbours} =
  runInNewContext(read('brushmask')+read('mask-surface')+read('brushes')+
    ';({protection,installMasks,isolate,encodeWeights,gather,mirroredDab,neighbours})',{THREE,atob,btoa});
const geo = new THREE.BufferGeometry();
const pos = new Float32Array([1,0,0,2,0,0,1,1,0,-1,0,0,-1,1,0,-2,0,0]);
geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
geo.setIndex([0,1,2,3,4,5]);
const {index} = geo;
const sm = {obj:'part',mesh:new THREE.Mesh(geo),count:6,pos,tris:index.array};
sm.native = {mesh:sm.mesh,count:6};
const native = new Float32Array([.25,0,1,0,0,0]);
protection(sm.native,native);
const mask = {id:'A',visible:false,enabled:true};
const data = {parts:{part:{active:'A',masks:[mask]}},weights:encodeWeights([.5,1,1,0,0,0])};
installMasks(sm,data);
assert.equal(sm.mask.tint.visible,false);
assert.equal(sm.native.mask.tint.visible,true);
assert.equal(encodeWeights(sm.mask.bits),data.weights);
assert.deepEqual([...sm.effectLocks],[.5,1,1,0,0,0]);
assert(isolate(sm,true));
assert.deepEqual([...geo.index.array],[0,1,2]);
assert.equal(sm.native.mask.tint.geometry.index,geo.index);
const pick = x=>new THREE.Raycaster(new THREE.Vector3(x,.2,5), new THREE.Vector3(0,0,-1)).intersectObject(sm.mesh,false).length;
assert.equal(pick(-1.2),0);
assert.equal(pick(1.2),1);
mask.enabled=false;
installMasks(sm,data,true);
assert.deepEqual([...sm.effectLocks],[.25,0,1,1,1,1]);
assert.deepEqual([...gather(pos,[0,0,0],10,null,null,sm.effectLocks).idx],[0,1]);
const before=pos.slice();
const nrm=new Float32Array(18);
for(let i=2;i<18;i+=3)nrm[i]=1;
mirroredDab('draw',pos,nrm,[1,0,0],2,.5,false,neighbours(sm.tris,6),[0,1,2,3,4,5],null,sm.effectLocks);
assert.notDeepEqual(pos,before);
assert.deepEqual(pos.slice(6),before.slice(6));
isolate(sm,false);
assert.equal(geo.index,index);
assert.equal(pick(-1.2),1);
assert.deepEqual([...native],[.25,0,1,0,0,0]);
assert.deepEqual([...sm.effectLocks],[.25,0,1,0,0,0]);
console.log('PASS mask weights, native protection, actual Three.js picks, mirrored draw and restore');
