// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { $ } from './core.js';
import { camera, controls, key, toThree } from './scene.js';
import { enterOrtho, leaveOrtho, onAxis } from './viewortho.js';

// ------------------------------------------------------------ axis gizmo
// Labels follow Blender: clicking an axis views the model from that side (-Y = front).
export const AXES = [
  { key: 'x', label: 'X', name: 'Rechts', b: [1, 0, 0], color: '#e5534b' },
  { key: '-x', label: '−X', name: 'Links', b: [-1, 0, 0], color: '#e5534b' },
  { key: 'y', label: 'Y', name: 'Hinten', b: [0, 1, 0], color: '#6cc644' },
  { key: '-y', label: '−Y', name: 'Vorne', b: [0, -1, 0], color: '#6cc644' },
  { key: 'z', label: 'Z', name: 'Oben', b: [0, 0, 1], color: '#4b8bf5' },
  { key: '-z', label: '−Z', name: 'Unten', b: [0, 0, -1], color: '#4b8bf5' },
];
export const gizmo = $('gizmo');
for (const axis of AXES) {
  axis.dir = toThree(axis.b);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'axis' + (axis.key.startsWith('-') ? ' neg' : '');
  btn.style.setProperty('--c', axis.color);
  btn.textContent = axis.label;
  btn.title = `${axis.name} (${axis.label})`;
  btn.setAttribute('aria-label', `Ansicht ${axis.name} (${axis.label})`);
  btn.addEventListener('click', () => snapView(axis.dir));
  gizmo.append(btn);
  axis.el = btn;
}
export const invQ = new THREE.Quaternion();
export const gv = new THREE.Vector3();
export function updateGizmo() {
  invQ.copy(camera.quaternion).invert();
  for (const axis of AXES) {
    gv.copy(axis.dir).applyQuaternion(invQ);
    const x = 48 + gv.x * 34;
    const y = 48 - gv.y * 34;
    axis.el.style.left = x + 'px';
    axis.el.style.top = y + 'px';
    axis.el.style.zIndex = String(Math.round((gv.z + 1) * 10));
    if (!axis.key.startsWith('-')) {
      const line = $('gl-' + axis.key);
      line.setAttribute('x2', String(x));
      line.setAttribute('y2', String(y));
    }
  }
}

export let snap = null;
export function snapView(dir) {
  if (!snap && onAxis(dir)) return;
  leaveOrtho();  // turn in perspective, arrive orthographic (viewortho.js)
  const offset = camera.position.clone().sub(controls.target);
  const radius = offset.length();
  const from = new THREE.Spherical().setFromVector3(offset);
  const goal = dir.clone();
  if (Math.abs(goal.y) > 0.999) goal.z += 0.0005; // top/bottom: keep Blender +Y pointing up on screen
  const to = new THREE.Spherical().setFromVector3(goal.normalize().multiplyScalar(radius));
  let dTheta = to.theta - from.theta;
  if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
  if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
  controls.autoRotate = false;
  $('turntable').checked = false;
  snap = { from, dTheta, dPhi: to.phi - from.phi, radius, start: performance.now(), ms: 320, dir: goal.clone() };
}
/** where a running axis animation is heading (null when none); stopSnap ends it where it is (numpad orbit) */
export const snapGoal = () => snap?.dir || null;
export function stopSnap() { snap = null; }
export function stepSnap() {
  if (!snap) return;
  const t = Math.min(1, (performance.now() - snap.start) / snap.ms);
  const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const s = new THREE.Spherical(snap.radius, snap.from.phi + snap.dPhi * e, snap.from.theta + snap.dTheta * e);
  camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(s));
  camera.lookAt(controls.target);
  if (t >= 1) { const dir = snap.dir; snap = null; enterOrtho(dir); }
}
