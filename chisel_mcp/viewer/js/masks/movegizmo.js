// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the Move tool and its gizmo, like Blender: with "Verschieben" chosen in the tool strip, three arrows (X red,
// Y green, Z blue, Blender's axes) and a white ring sit on the selection (Edit Mode) or the chosen masks (Object
// Mode). Dragging an arrow moves along that axis only, dragging the ring moves freely; letting go keeps it, Esc or
// right click puts it back. Clicks elsewhere still select. While an axis is locked (an arrow, or X / Y / Z during
// G) a line in its colour runs through the start point, as in Blender.
import * as THREE from 'three';
import { $, ui } from '../core.js';
import { camera, maskGroup, mk, renderer, vp } from '../scene.js';
import { AXIS, AXIS_COLOR } from './axis.js';
import { chosen, objectMode, updateObjBar } from './objmode.js';
import { cancelObjModal, startObjTransform } from './objxform.js';
import { editableSelection, evaluated, previewInput } from './modview.js';
import { startGrab } from './select.js';
import { maskById } from './state.js';

mk.moveTool = false;
const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  parent?.appendChild(n);
  return n;
}
const svg = el('svg', { class: 'overlay movegizmo', 'aria-hidden': 'true' });
vp.appendChild(svg);
const axisLine = el('line', { class: 'mg-axisline', display: 'none' }, svg);
const arrows = {};
for (const k of ['x', 'y', 'z']) {
  const g = el('g', { class: 'mg-arrow', display: 'none' }, svg);
  arrows[k] = { g, line: el('line', { class: 'mg-line', stroke: AXIS_COLOR[k] }, g), head: el('polygon', { fill: AXIS_COLOR[k] }, g),
    hit: el('line', { class: 'mg-hit' }, g) };
  g.addEventListener('pointerdown', (e) => begin(e, k));
}
const ring = el('circle', { class: 'mg-ring', r: 11, display: 'none' }, svg);
ring.addEventListener('pointerdown', (e) => begin(e, null));

let mode = null;  // 'edit' or 'object': what the gizmo sits on right now
function begin(e, axis) {
  if (e.button !== 0 || !mode) return;
  e.preventDefault();
  e.stopPropagation();
  mk.mouse = { clientX: e.clientX, clientY: e.clientY };
  if (mode === 'edit') {
    const m = maskById(mk.sel);
    if (previewInput(m) && !editableSelection(m)) return;
    startGrab(true, axis);
  }
  else {
    if (mk.objModal?.waitGizmo) cancelObjModal();
    startObjTransform('grab', axis, true);
  }
}

// what the gizmo sits on: the chosen points of the mask being edited, or all points of the chosen masks
import { objectCenter } from './objectpivot.js';
function target() {
  if (ui.mode !== 'full' || !maskGroup.visible || !mk.moveTool || mk.drag || mk.modal || (mk.objModal && !mk.objModal.waitGizmo) || mk.creating) return null;
  const m = maskById(mk.sel);
  const mesh = previewInput(m) ? evaluated(m) : null;
  if (previewInput(m) && (!mesh || [...mk.selPts].some(i => mesh.vmap[i] == null))) return null;
  if (!m && objectMode()) {
    if (mk.nativePart) return {c:mk.nativePart.node.position.clone(),mode:'object'};
    const masks=chosen();
    return masks.length ? {c:objectCenter(masks),mode:'object'} : null;
  }
  const pts = m ? (mk.tool === 'edit' ? [...mk.selPts].map(i => mesh ? mesh.v[mesh.vmap[i]] : m.v[i]).filter(Boolean) : [])
    : [];
  if (!pts.length) return null;
  const c = new THREE.Vector3();
  for (const p of pts) c.add(p);
  return { c: c.multiplyScalar(1 / pts.length), mode: m ? 'edit' : 'object' };
}
const _v = new THREE.Vector3();
function proj(p, r) {
  _v.copy(p).project(camera);
  return [(_v.x + 1) / 2 * r.width, (1 - _v.y) / 2 * r.height, _v.z];
}
const hide = (n) => n.setAttribute('display', 'none');
const show = (n) => n.removeAttribute('display');
// the screen direction of axis k at c (unit), and how long 75 px of it look there (short = it points at you)
function screenAxis(c, k, r) {
  const wpp = 2 * c.distanceTo(camera.position) * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / (r.height || 1);
  const s0 = proj(c, r); const s1 = proj(c.clone().addScaledVector(AXIS[k], 75 * wpp), r);
  const dx = s1[0] - s0[0]; const dy = s1[1] - s0[1]; const len = Math.hypot(dx, dy);
  return { s0, len, u: len > 1e-6 ? [dx / len, dy / len] : [1, 0], behind: s0[2] > 1 || s1[2] > 1 };
}
function line(n, a, b) { n.setAttribute('x1', a[0]); n.setAttribute('y1', a[1]); n.setAttribute('x2', b[0]); n.setAttribute('y2', b[1]); }
const at = (s, u, d) => [s[0] + u[0] * d, s[1] + u[1] * d];

let pressed = '';
function syncButtons() {  // the tool strips show which tool is on
  const key = `${mk.tool}|${mk.moveTool}`;
  if (key === pressed) return;
  pressed = key;
  document.querySelectorAll('#maskTools .mtool[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === mk.tool && !mk.moveTool)));
  $('maskTools').querySelector('[data-act="move"]').setAttribute('aria-pressed', String(!!mk.moveTool));
  updateObjBar(!$('maskObjBar').hidden);
}

export function stepMoveGizmo() {
  syncButtons();
  const r = renderer.domElement.getBoundingClientRect();
  const md = ['grab', 'extrude'].includes(mk.modal?.kind) ? mk.modal : mk.objModal?.kind === 'grab' ? mk.objModal : null;
  if (md?.axis) {  // the locked axis as a long line through where the move started
    const a = screenAxis(md.c, md.axis, r);
    if (a.behind || a.len < 1) hide(axisLine);
    else { line(axisLine, at(a.s0, a.u, -4000), at(a.s0, a.u, 4000)); axisLine.setAttribute('stroke', AXIS_COLOR[md.axis]); show(axisLine); }
  } else hide(axisLine);
  const t = target();
  mode = t?.mode || null;
  if (!t || proj(t.c, r)[2] > 1) { hide(ring); for (const k in arrows) hide(arrows[k].g); return; }
  const s0 = proj(t.c, r);
  ring.setAttribute('cx', s0[0]); ring.setAttribute('cy', s0[1]);
  show(ring);
  for (const k of ['x', 'y', 'z']) {
    const { g, line: ln, head, hit } = arrows[k];
    const a = screenAxis(t.c, k, r);
    if (a.behind || a.len < 14) { hide(g); continue; }  // pointing straight at the camera: Blender hides it too
    const { u } = a; const tip = at(s0, u, a.len); const p = [-u[1], u[0]];
    line(ln, at(s0, u, 15), at(tip, u, -9));
    line(hit, at(s0, u, 13), at(tip, u, 3));
    const b = at(tip, u, -11);
    head.setAttribute('points', [tip, [b[0] + p[0] * 5, b[1] + p[1] * 5], [b[0] - p[0] * 5, b[1] - p[1] * 5]].map((q) => q.join(',')).join(' '));
    show(g);
  }
}
