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
