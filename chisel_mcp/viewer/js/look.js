// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- how the main mesh looks while editing (Full Mode): a few matcaps tuned so the form reads well AND the
// mask colours, white net lines and orange selected points stay clear on top of it. Watch / Light keep "Ton".
// The choice is kept per browser.
import * as THREE from 'three';
import { $, ui } from './core.js';
import { applyShading, camera, controls, key, materials, mk, scene } from './scene.js';

const LOOKS = {  // radial matcap stops: highlight, body, shadow, edge
  ton: ['#f6efe4', '#c9bba8', '#5d554c', '#2c2824'],
  grau: ['#c9ccd1', '#9a9ea6', '#4b4e54', '#232528'],
  dunkel: ['#7f848c', '#5b5f66', '#2f3136', '#17181a'],
};
const cache = {};
function matcap(name) {
  if (cache[name]) return cache[name];
  const [a, b, c, d] = LOOKS[name];
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(100, 88, 8, 128, 128, 140);
  grad.addColorStop(0, a); grad.addColorStop(0.45, b); grad.addColorStop(0.85, c); grad.addColorStop(1, d);
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return (cache[name] = tex);
}

const STORE = 'chisel-edit-look';
let editLook = 'grau';
try { editLook = localStorage.getItem(STORE) || 'grau'; } catch { /* private window */ }
if (!LOOKS[editLook]) editLook = 'grau';

export function applyLook() {
  const name = ui.mode === 'full' ? editLook : 'ton';
  materials.matcap.matcap = matcap(name);
  materials.matcap.needsUpdate = true;
  if (mk.xray && ui.shade === 'matcap') applyShading();
  document.querySelectorAll('#mainLook button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.look === editLook)));
}

$('mainLook').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-look]');
  if (!b) return;
  editLook = b.dataset.look;
  try { localStorage.setItem(STORE, editLook); } catch { /* not kept */ }
  if (ui.shade !== 'matcap') {  // the colour is a matcap: switch to it so the click shows something
    ui.shade = 'matcap';
    document.querySelectorAll('#shading button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.shade === 'matcap')));
    applyShading();
  }
  applyLook();
});

// "Licht": the key light comes from just above and beside the camera, so the side you look at is always lit
scene.add(key.target);
export function followLight() {
  const off = camera.position.clone().sub(controls.target);
  const side = new THREE.Vector3().crossVectors(camera.up, off).normalize().multiplyScalar(off.length() * 0.35);
  key.position.copy(camera.position).add(side).addScaledVector(camera.up, off.length() * 0.45);
  key.target.position.copy(controls.target);
}
