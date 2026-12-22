// SPDX-License-Identifier: AGPL-3.0-or-later
// Run from the isolated source root: node tests/sculpt_mask_band_test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const read = name => readFileSync('chisel_mcp/viewer/js/sculpt/'+name+'.js','utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const THREE = await import('data:text/javascript;base64,'+
  readFileSync('chisel_mcp/viewer/vendor/three/build/three.module.min.js').toString('base64'));
const {isolate,setBand,surfaceBand,neighbours} = runInNewContext(
  ['brushmask','mask-surface','mask-band','brushes'].map(read).join('\n')+
  ';({isolate,setBand,surfaceBand,neighbours})',{THREE,atob,btoa});
const n=321, layer=n*n, count=layer*2;
const idx=[],pos=new Float32Array(3*count),bits=new Float32Array(count);
for(let i=0;i<count;i++) {
  const x=i%n,y=Math.floor(i/n)%n;
  pos.set([x-160,y-160,i>=layer?.01:0],3*i);
  bits[i]=+(i<layer&&(x-160)**2+(y-160)**2<76**2);
  if(x<n-1&&y<n-1)idx.push(i,i+1,i+n,i+1,i+n+1,i+n);
}
// Two almost coincident sheets meet only at the upper rim.
for(let i=layer-n;i<layer-1;i++)idx.push(i,i+1,i+layer,i+1,i+1+layer,i+layer);
const geo=new THREE.BufferGeometry();
geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
geo.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(pos.length),3));
geo.setIndex(idx);
const mesh=new THREE.Mesh(geo,new THREE.MeshMatcapMaterial());
const sm={mesh,count,pos,tris:geo.index.array,nb:neighbours(idx,count),look:{material:mesh.material},mask:{bits,tint:{geometry:new THREE.BufferGeometry()}}};
const original=geo.index, points=pos.slice(), raw=bits.slice();
assert(isolate(sm,true));
const filtered=geo.index,locks=sm.effectLocks.slice();
const b=surfaceBand(sm,sm.isolation.shown);
assert(b.indices.length>0 && !b.indices.some(i=>i>=layer));
const mid=160*n+160;
assert(b.fade[mid+76]>0 && b.fade[mid+76]<b.fade[mid+90]&&b.fade[mid+90]<1&&b.fade[mid+102]>1);
mesh.matrix.makeScale(.01,.01,.01);
const tiny=surfaceBand(sm,sm.isolation.shown);
assert.deepEqual(tiny.indices,b.indices);
for(let i=0;i<count;i++)assert(Math.abs(tiny.fade[i]-b.fade[i])<1e-5);
mesh.matrix.identity();
const ray=x=>new THREE.Raycaster(new THREE.Vector3(x,.2,30),new THREE.Vector3(0,0,-1)).intersectObject(mesh,true).length;
for(let i=0;i<3;i++) {
  assert(setBand(sm,true));assert.equal(mesh.children.length,1);assert.equal(ray(81),0);assert(ray(10)>0);
  assert.equal(geo.index,filtered);assert.deepEqual(sm.effectLocks,locks);
  if(i!==2){setBand(sm,false);assert.equal(mesh.children.length,0)}
}
assert(isolate(sm,false));assert.equal(mesh.children.length,0);assert.equal(geo.index,original);
assert.deepEqual(pos,points);assert.deepEqual(raw,bits);
console.log('PASS points, triangles, context, back sheet, scale, picks, cleanup',count,idx.length/3,b.indices.length/3,0);
