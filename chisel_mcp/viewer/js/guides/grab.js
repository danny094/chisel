// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- G moves, like in Blender: the chosen point (or the whole selected line when no point is chosen) follows the
// mouse; X / Y / Z lock the move onto that world axis (press again to free it), typed digits move exactly that far
// in metres along the locked axis (- flips). Click or Enter keeps it, right click or Esc puts everything back.
// A free single point slides on the surface; a free whole line moves parallel to the screen.
import * as THREE from 'three';
import { $, hooks } from '../core.js';
import { rayFrom, surfaceHit } from '../masks/surface.js';
import { raycaster } from '../notes.js';
import { camera, controls, renderer, toThree, vp } from '../scene.js';
import { AXES, onAxisLine } from './angles.js';
import { drawGuides } from './draw.js';
import { editActive } from './pick.js';
import { neighbours, snapLabel, snapPoint } from './snap.js';
import { emit, gl, guideById, saveGuide } from './state.js';
import { guideStatus, typing, updateGuideBar } from './tool.js';

export const grab = { on: false };
const plane = new THREE.Plane();
const _hit = new THREE.Vector3();

function screenPoint(e) {  // where the mouse ray meets the plane through the anchor, parallel to the screen
  rayFrom(e);
  return raycaster.ray.intersectPlane(plane, _hit) ? _hit.clone() : null;
}

function start() {
  const g = guideById(gl.sel);
  if (!g || gl.draft) return;
  if (g.locked) { guideStatus('Die Linie ist gesperrt.', true); return; }
  const idx = gl.selPt?.gid === g.id ? [gl.selPt.i] : g.pts.map((_, i) => i);
  const orig = idx.map((i) => g.pts[i].p.clone());
  const anchor = orig.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(orig.length);
  plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), anchor);
  Object.assign(grab, { on: true, g, idx, orig, anchor, axis: null, num: '', from: gl.mouse ? screenPoint(gl.mouse) : null });
  gl.moving = true;
  controls.enabled = false;
  $('guideFoot').hidden = false;  // the readout shows even with the drawing tool off
  show(new THREE.Vector3());
}

function delta(e) {
  gl.snap = null;
  const d = rawDelta(e);
  if (grab.idx.length !== 1 || grab.axis) return d;  // one free point: onto another point or a clean angle
  const i = grab.idx[0];
  const to = snapPoint(grab.orig[0].clone().add(d), neighbours(grab.g, i), e && !grab.num ? e : null, { g: grab.g, i });
  return to.sub(grab.orig[0]);
}

function rawDelta(e) {
  if (grab.axis) {
    const dir = toThree(AXES[grab.axis]).normalize();
    if (grab.num && grab.num !== '-') return dir.multiplyScalar(Number(grab.num.replace(',', '.')) || 0);
    const p = e && onAxisLine(e, grab.anchor, grab.axis);
    return p ? p.sub(grab.anchor) : new THREE.Vector3();
  }
  if (!e) return new THREE.Vector3();
  if (grab.idx.length === 1) {  // one point: it stays on the surface
    const p = surfaceHit(e)?.p;
    if (p) return p.sub(grab.orig[0]);
  }
  const p = screenPoint(e);
  return p && grab.from ? p.sub(grab.from) : new THREE.Vector3();
}

function show(d) {
  grab.idx.forEach((i, k) => { grab.g.pts[i].p.copy(grab.orig[k]).add(d); });
  drawGuides();
  const what = grab.idx.length === 1 ? `Punkt ${grab.idx[0] + 1}` : 'Ganze Linie';
  const ax = grab.axis ? ` · Achse ${grab.axis.toUpperCase()}` : '';
  const num = grab.num ? ` · ${grab.num} m` : '';
  const snap = gl.snap ? ` · eingerastet ${snapLabel()}` : '';
  $('guideAngle').textContent = `G · ${what}${ax}${num} · Weg ${d.length().toFixed(3)} m${snap}`;
}

(hooks.webglPause ||= []).push(() => { if (grab.on) end(false); grab.eatMenu = false; });

function end(keep) {
  if (!keep) grab.idx.forEach((i, k) => { grab.g.pts[i].p.copy(grab.orig[k]); });
  else saveGuide(grab.g);
  grab.on = false;
  gl.moving = false;
  gl.snap = null;
  controls.enabled = true;
  $('guideAngle').textContent = '';
  drawGuides();
  emit();
  updateGuideBar();
}

window.addEventListener('keydown', (e) => {
  if (typing(e.target)) return;
  const k = e.key.toLowerCase();
  if (!grab.on) {
    if (k === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey && editActive() && gl.sel && !gl.draft) {
      e.preventDefault();
      e.stopImmediatePropagation();
      start();
    }
    return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();  // while G runs, X / Y / Z / digits belong to it (not to delete or the mask keys)
  if (['x', 'y', 'z'].includes(k)) { grab.axis = grab.axis === k ? null : k; grab.num = ''; }
  else if (/^[0-9]$/.test(k)) grab.num += k;
  else if ((k === '.' || k === ',' || e.code === 'Period' || e.code === 'Comma' || e.code === 'NumpadDecimal') && !grab.num.includes('.')) grab.num += '.';  // any decimal key, any layout
  else if (k === '-') grab.num = grab.num.startsWith('-') ? grab.num.slice(1) : '-' + grab.num;
  else if (k === 'backspace') grab.num = grab.num.slice(0, -1);
  else if (k === 'enter') { end(true); return; }
  else if (k === 'escape') { end(false); return; }
  if (grab.num && !grab.axis) guideStatus('Für einen genauen Weg zuerst X, Y oder Z drücken.', true);
  show(delta(gl.mouse));
}, true);

vp.addEventListener('pointermove', (e) => { if (grab.on && !grab.num) show(delta(e)); });
vp.addEventListener('pointerdown', (e) => {
  if (!grab.on || e.target !== renderer.domElement) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.button === 2) { grab.eatMenu = true; end(false); } else if (e.button === 0) end(true);
}, true);
vp.addEventListener('contextmenu', (e) => {
  if (!grab.eatMenu) return;
  grab.eatMenu = false;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
