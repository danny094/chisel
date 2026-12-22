// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the rest of Blender's numpad views (1 / 3 / 7 and Ctrl are in masks/keys.js): 9 turns to the opposite side,
// 4 / 6 orbit left / right and 8 / 2 up / down in 15 degree steps, 5 switches orthographic / perspective.
// 9 is also the way to the back, left and bottom views where the browser takes Ctrl+number for its tabs.
// In every mode; a running action that reads digits (G with a typed distance, bevel width) has the key first.
import * as THREE from 'three';
import { $, isTyping } from './core.js';
import { camera, controls, mk } from './scene.js';
import { snapGoal, snapView, stopSnap } from './gizmo.js';
import { enterOrtho, isOrtho, leaveOrtho } from './viewortho.js';

const STEP = THREE.MathUtils.degToRad(15);
const UP = new THREE.Vector3(0, 1, 0);

const offset = () => camera.position.clone().sub(controls.target);

function stopTurning() {
  controls.autoRotate = false;
  const turn = $('turntable');
  if (turn) turn.checked = false;
}

/** yaw: + = the camera goes right around the model; pitch: + = up (never over the pole) */
function orbit(yaw, pitch) {
  const goal = snapGoal();  // a key right after 1 / 3 / 7: start from where that view is heading
  if (goal) {
    const dist = offset().length();  // measure before the camera moves
    stopSnap();
    camera.position.copy(controls.target).addScaledVector(goal.clone().normalize(), dist);
  }
  stopTurning();
  leaveOrtho();  // like Blender's Auto Perspective: orbiting leaves the axis view
  const off = offset().applyAxisAngle(UP, yaw);
  if (pitch) {
    const right = new THREE.Vector3().crossVectors(off, UP).normalize();
    const next = off.clone().applyAxisAngle(right, pitch);
    if (right.lengthSq() > 0 && Math.abs(next.clone().normalize().y) < 0.998) off.copy(next);
  }
  camera.position.copy(controls.target).add(off);
  camera.lookAt(controls.target);
  controls.update();
}

const KEYS = {
  Numpad4: () => orbit(-STEP, 0),
  Numpad6: () => orbit(STEP, 0),
  Numpad8: () => orbit(0, STEP),
  Numpad2: () => orbit(0, -STEP),
  Numpad9: () => snapView((snapGoal() || offset()).clone().normalize().negate()),
  Numpad5: () => { if (isOrtho()) leaveOrtho(); else { stopTurning(); enterOrtho(offset().normalize()); } },
};

window.addEventListener('keydown', (e) => {
  const run = KEYS[e.code];
  if (!run || e.defaultPrevented || (mk.modal && mk.modal.kind!=='bridge') || mk.objModal || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
  e.preventDefault();
  run();
});
