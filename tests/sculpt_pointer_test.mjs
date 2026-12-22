// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as THREE from '../chisel_mcp/viewer/vendor/three/build/three.module.min.js';

const handlers = {}, canvas = {getBoundingClientRect: () => ({left:0,top:0,width:100,height:100})};
const vp = {addEventListener: (type, fn) => { handlers[type] = fn; }};
const sc = {on:true}, sm = {mesh:new THREE.Mesh(new THREE.PlaneGeometry(1,1))}, th = {};
const camera = new THREE.PerspectiveCamera(60,1,.1,100);
camera.position.z = 3;
camera.updateMatrixWorld();
const input = readFileSync('chisel_mcp/viewer/js/sculpt/input.js','utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
runInNewContext(input, {THREE, hooks:{}, sc, sm, th, vp, camera, renderer:{domElement:canvas},
  requestAnimationFrame:fn=>fn(), placeRing(){}, hide3d(){}});
function press(extra={}) {
  let stopped=false;
  handlers.pointerdown({target:canvas, pointerType:'mouse', button:0, clientX:1,clientY:1,
    preventDefault(){}, stopImmediatePropagation(){stopped=true;}, ...extra});
  return stopped;
}
assert.equal(press(),true);
handlers.pointermove({clientX:50,clientY:50,buttons:1});
handlers.pointerup({});
assert.equal(sc.dirty,undefined);
assert.equal(press({pointerType:'pen'}),true);
for (const e of [{button:1},{button:2},{pointerType:'touch'},{ctrlKey:true},{metaKey:true},{target:{}}])
  assert.equal(press(e),false);
for (const field of ['strandMode','ballMode','busy']) {
  sc[field]=true;
  assert.equal(press(),false);
  sc[field]=false;
}
th.on=true; assert.equal(press(),false);
th.on=false; sc.on=false; assert.equal(press(),false);
console.log('Sculpt misses, crossing, navigation and mode guards OK');
