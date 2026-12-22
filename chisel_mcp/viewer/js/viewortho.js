// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- an axis view is orthographic, like Blender's "Auto Perspective": after a click on the axis gizmo the camera
// narrows to a 1 degree field of view from far away (as good as parallel: two edges one behind the other cover each
// other exactly), with the same part of the model filling the view. Rotating away goes back to the normal
// perspective; zoom and pan keep it. The masks' pull toward the camera (offset.js) shrinks by the same factor, so
// it moves them by the same millimetres as before.
import * as THREE from 'three';
import { camera, controls, root } from './scene.js';
import { setPullScale } from './masks/offset.js';

const PERSP = 40, ORTHO = 1;
const deg = THREE.MathUtils.degToRad;
let axis = null;  // the view direction (target -> camera) while orthographic
let reach = 1;  // how far the model reaches around the target (for the clip planes)

export const isOrtho = () => !!axis;
// Share the snapped view rather than testing the damped camera a second time.
export const onAxis = normal => !!axis && axis.dot(normal) > .999999;

function refit(fov) {  // the same visible height at the target with another field of view
  const off = camera.position.clone().sub(controls.target);
  const h = 2 * off.length() * Math.tan(deg(camera.fov) / 2);
  camera.fov = fov;
  camera.position.copy(controls.target).addScaledVector(off.normalize(), h / (2 * Math.tan(deg(fov) / 2)));
}
function clip() {  // near and far around the model only: depth stays precise from far away
  const d = camera.position.distanceTo(controls.target);
  camera.near = Math.max(0.001, d - reach);
  camera.far = d + reach;
  camera.updateProjectionMatrix();
}

export function enterOrtho(dir) {
  if (!axis) refit(ORTHO);
  axis = dir.clone().normalize();
  const box = root ? new THREE.Box3().setFromObject(root) : null;
  const r = box && !box.isEmpty() ? box.getSize(new THREE.Vector3()).length() : 1;
  reach = Math.max(1, controls.target.distanceTo(box && !box.isEmpty() ? box.getCenter(new THREE.Vector3()) : controls.target) * 2 + r * 2);
  setPullScale(Math.tan(deg(ORTHO) / 2) / Math.tan(deg(PERSP) / 2));
  clip();
}
export function leaveOrtho() {
  if (!axis) return;
  axis = null;
  refit(PERSP);
  const d = camera.position.distanceTo(controls.target);
  camera.near = Math.max(d / 1000, 0.001);
  camera.far = Math.max(d * 100, 100);
  camera.updateProjectionMatrix();
  setPullScale(1);
}

// only the person's own rotating leaves the axis view; the controls' damping that still glides after the click
// is put back onto the axis
let dragging = false;
controls.addEventListener('start', () => { dragging = true; });
controls.addEventListener('end', () => { dragging = false; });
controls.addEventListener('change', () => {
  if (!axis) return;
  const off = camera.position.clone().sub(controls.target);
  if (off.clone().normalize().dot(axis) < 0.99999) {
    if (dragging) { leaveOrtho(); return; }
    camera.position.copy(controls.target).addScaledVector(axis, off.length());
    camera.lookAt(controls.target);
  }
  clip();
});

// Parallel rays for the optional Edit drafting layer. OrbitControls keeps
// its normal perspective dolly/pan model and the same on-screen scale at
// the target. Align the two projected rows to exact project axes, even at
// the poles where the orbit camera needs a tiny tilt to keep its up vector.
const basis=[
  ['x',new THREE.Vector3(1,0,0)],['y',new THREE.Vector3(0,0,-1)],['z',new THREE.Vector3(0,1,0)]
];
export function draftProjection(enabled) {
  const normal=enabled && axis && basis.find(([,v])=>Math.abs(axis.dot(v))>.999999);
  if(!normal){
    if(camera.userData.draftNormal){
      delete camera.userData.draftNormal;
      camera.updateProjectionMatrix();
    }
    return null;
  }
  const d=camera.position.distanceTo(controls.target);
  const y=d*Math.tan(deg(camera.fov)/2), x=y*camera.aspect;
  const inverse=camera.quaternion.clone().invert();
  const matrix=camera.projectionMatrix.makeOrthographic(-x,x,y,-y,camera.near,camera.far);
  const dirs=[];
  for(const [name,v] of basis){
    if(name===normal[0])continue;
    const row=v.clone().applyQuaternion(inverse);
    const i=Math.abs(row.x)>Math.abs(row.y)?0:1;
    const sign=Math.sign(i?row.y:row.x);
    dirs[i]=[name,sign,controls.target.dot(v)];
    row.multiplyScalar(sign/(i?y:x));
    const e=matrix.elements;
    e[i]=row.x;e[i+4]=row.y;e[i+8]=row.z;e[i+12]=row.z*d;
  }
  camera.projectionMatrixInverse.copy(matrix).invert();
  const side=Math.sign(axis.dot(normal[1]));
  camera.userData.draftNormal=normal[1].clone().multiplyScalar(side);
  return {key:normal[0]+side,dirs,perMetre:1/(2*y)};
}
