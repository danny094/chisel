// SPDX-License-Identifier: AGPL-3.0-or-later
// Viewer scene doubles: check background lifecycle and geometry without a WebGL context.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {Matrix4,Quaternion} from '../chisel_mcp/viewer/vendor/three/build/three.module.min.js';
import {axes,placement} from '../chisel_mcp/viewer/js/reference-calibration.js';
class V {
  constructor(x=0,y=0,z=0){this.set(x,y,z)}
  set(x,y,z){Object.assign(this,{x,y,z});return this}
  copy(v){return this.set(v.x,v.y,v.z)}
  dot(v){return this.x*v.x+this.y*v.y+this.z*v.z}
  multiplyScalar(a){return this.set(a*this.x,a*this.y,a*this.z)}
  addScaledVector(v,a){return this.set(this.x+a*v.x,this.y+a*v.y,this.z+a*v.z)}
  lerp(v,a){return this.multiplyScalar(1-a).addScaledVector(v,a)}
  crossVectors(a,b){return this.set(a.y*b.z-b.y*a.z,a.z*b.x-b.z*a.x,a.x*b.y-b.x*a.y)}
  applyQuaternion(q){return this.z===1 ? this.copy(q) : this}
}
let mode='edit-studio', axis=new V(0,0,1), mesh;
const requests=[];
const THREE={
  Matrix4, Vector3:V, TextureLoader:class { load(url,done) {
    const map={url,done,dispose(){this.disposed=true}};
    requests.push(map);
    return map;
  }},
  Mesh:class {constructor(geometry,material){Object.assign(this,{geometry,material,quaternion:new Quaternion(),position:new V(),scale:new V()})} rotateZ(){}},
  PlaneGeometry:class {dispose(){}}, MeshBasicMaterial:class {constructor(init){Object.assign(this,init)}dispose(){}},
};
const camera={position:new V(0,0,10),quaternion:axis,far:12,near:8};
const scene={add(o){mesh=o},remove(){mesh=null}};
const read=file=>readFileSync('chisel_mcp/viewer/js/'+file+'.js','utf8').replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'');
const match=read('viewortho').match(/const onAxis = .*;/)?.[0]||'';
const bg=runInNewContext(match+'\n'+read('reference-background')+'\n;({stepBackground,syncBackground,previewSettings})',{
  camera,scene,axes,placement,THREE,isOrtho:()=>!!axis,get axis(){return axis},
  document:{body:{classList:{contains:k=>k===mode}}},toThree:([x,y,z])=>new V(x,z,-y),
});
const slot=id=>({visible:true,locked:true,a:[.5,.9],b:[.5,.1],id,opacity:.36});
const state={reference_scope:'A',references:['a','b'].map(id=>({id,width:640,height:480})),
  reference_layout:{height:800,slots:{front:slot('a'),side:slot('b')}}};
const tick=()=>{bg.stepBackground();return !!mesh?.visible};
bg.syncBackground(state);tick();requests[0].done();assert.ok(tick());
assert.equal(mesh.material.opacity,.36);
const base=mesh.scale.x;
mode='object-studio';assert.ok(tick());
camera.position.x=.2;camera.position.z=5;camera.far=7;camera.near=3;
assert.ok(tick());assert.ok(Math.abs(mesh.scale.x/base-(camera.far-.004)*2/(12-.004))<1e-8);
mode='edit-studio';camera.userData={draftNormal:axis};
assert.ok(tick());
const trueWidth=mesh.scale.x;
assert.ok(Math.abs(trueWidth-base*10/(12-.004))<1e-8);
assert.equal(mesh.position.x,0);
camera.position.x=-.2;camera.position.z=4;
assert.ok(tick());assert.equal(mesh.scale.x,trueWidth);assert.equal(mesh.position.x,0);
delete camera.userData.draftNormal;
camera.quaternion=new V(.002,0,Math.cos(.002));
assert.ok(tick());
axis=camera.quaternion=new V(1,0,0);camera.position.set(5,0,0);assert.ok(!tick());
axis=camera.quaternion=new V(0,0,1);camera.position.set(0,0,5);assert.ok(tick());
requests[1].done();assert.ok(tick());assert.equal(mesh.material.map,requests[0]);
mode='sculpt-studio';for(let i=0;i<25;i++){bg.syncBackground(state);assert.ok(tick())}
assert.equal(requests.length,2);
bg.previewSettings({slots:{front:{...slot('a'),visible:false}}});assert.ok(!tick());
bg.previewSettings(null);assert.ok(tick());axis=null;assert.ok(!tick());
bg.syncBackground({...state,reference_scope:'B'});
assert.ok(requests.every(r=>r.disposed));assert.ok(!mesh);
console.log('Reference: Edit/Object/Sculpt, pan, zoom, damped axis, late image, preview, project cleanup OK');
