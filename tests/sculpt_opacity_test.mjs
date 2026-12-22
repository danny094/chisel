// SPDX-License-Identifier: AGPL-3.0-or-later
// From the source root: node tests/sculpt_opacity_test.mjs
import assert from 'node:assert/strict';
import * as THREE from '../chisel_mcp/viewer/vendor/three/build/three.module.min.js';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source = readFileSync('chisel_mcp/viewer/js/sculpt/opacity.js', 'utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const {displaySurface,clearFade} = runInNewContext(source+';({displaySurface,clearFade})',{THREE});
const geometry = new THREE.PlaneGeometry();
const base = new THREE.MeshMatcapMaterial();
const marked = base.clone();
marked.color.set(0xf5b041);
const mesh = new THREE.Mesh(geometry,base);
const neighbor = new THREE.Mesh(geometry,base);
const sm = {mesh,look:{opacity:1}};
const originalIndex = geometry.index;
const originalPos = geometry.attributes.position.array.slice();
let disposed = 0;
geometry.addEventListener('dispose',()=>assert.fail('disposed active mesh'));
base.addEventListener('dispose',()=>assert.fail('disposed shared material'));
for (const opacity of [1,.5,.01,0,.6,1]) {
  sm.look.opacity = opacity;
  displaySurface(sm, base);
  assert.equal(mesh.visible, opacity>0);
  assert.equal(neighbor.material, base);
  assert.equal(base.opacity,1);
  assert.equal(base.transparent,false);
  if (opacity>0 && opacity<1) {
    const {depth,color} = sm.fade;
    assert.equal(mesh.material.opacity,opacity);
    assert.equal(depth.geometry,geometry);
    assert.equal(depth.material.colorWrite,false);
    assert.equal(depth.material.depthWrite,true);
    assert(depth.renderOrder>-10000 && depth.renderOrder<mesh.renderOrder);
    for (const m of [depth.material,color]) m.addEventListener('dispose',()=>disposed++);
    const hits = new THREE.Raycaster(new THREE.Vector3(.1,.2,1),new THREE.Vector3(0,0,-1)).intersectObject(mesh,true);
    assert.equal(hits.length,1);
    displaySurface(sm, marked);
    assert.equal(marked.opacity,1);
    assert.equal(mesh.material.opacity,opacity);
    assert(mesh.material.color.equals(marked.color));
  } else {
    assert.equal(mesh.material,base);
    assert.equal(mesh.children.length,0);
  }
}
assert.equal(disposed,6);
sm.look.opacity=.4;
displaySurface(sm,base);
clearFade(sm);
assert.equal(mesh.children.length,0);
assert.equal(geometry.index,originalIndex);
assert.deepEqual(geometry.attributes.position.array,originalPos);
console.log('PASS local opacity, display highlights, depth, no extra hits, disposal');
