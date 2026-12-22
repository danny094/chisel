// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as THREE from '../chisel_mcp/viewer/vendor/three/build/three.module.min.js';

const source = readFileSync(new URL('../chisel_mcp/viewer/js/scene.js', import.meta.url),'utf8');
const functions = source.slice(source.indexOf('export function frame('),source.indexOf('export function setupAnimations')).replace(/^export /gm,'');
for (const aspect of [1.6, 0.42]) {
  const camera = new THREE.PerspectiveCamera(40,aspect,.01,100);
  camera.position.set(0,0,1);
  const controls = {target:new THREE.Vector3(), update() { camera.lookAt(this.target); camera.updateMatrixWorld(); }};
  const mk = {list:[0,.3,10].map((x,i)=>({id:i,grouped:true,space:true,
    v:[new THREE.Vector3(x-.05,-.05,-.05),new THREE.Vector3(x+.05,.05,.05)]}))};
  const env = {ui:{mode:"full"}, THREE, camera, controls, mk, hooks:{maskVisible:m=>m.id!==2}, framedOnce:false,
    referenceMesh:false, fold:{}, grid:new THREE.Group()};
  runInNewContext(functions+';frame(true)',env);
  assert.ok(Math.abs(controls.target.x-.15)<1e-12);
  for (const m of mk.list.slice(0,2)) for (const vertex of m.v) {
    const p = vertex.clone().project(camera);
    assert.ok(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<1);
  }
  env.hooks.maskVisible = m=>m.id===0;
  runInNewContext('frame(true)',env);
  assert.ok(controls.target.length()<1e-12);
}
