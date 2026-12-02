// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Ctrl+B while edges are marked (both points of an edge): bevel like Blender. The mouse distance to the middle
// of the marked edges sets the width (further away = wider), the wheel (or + / -, or a digit) the number of rows.
// The mask itself shows the result while it runs (rebuilt from the state before on every change). A click or Enter
// keeps it, Esc or a right click goes back. Afterwards the new strip is marked, like in Blender.
import * as THREE from 'three';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { applyBevel, selectedEdges } from './bevel.js';
import { pushHistory, restore, snapshot } from './edit.js';
import { screenOf } from './pick.js';
import { saveMask } from './save.js';
import { maskById } from './state.js';
import { mk, vp } from '../scene.js';

const MAX = 12;
mk.bevelSegs = 1;  // remembered for the next Ctrl+B
const ERR = {
  none: 'Bevel: erst Kanten markieren (beide Punkte einer Kante).',
  border: 'Bevel: Randkanten (nur eine Fläche) lassen sich wie in Blender nicht beveln.',
  junction: 'Bevel: an einem Punkt treffen sich mehr als zwei markierte Kanten – das geht noch nicht.',
  fan: 'Bevel: an einem Punkt hängen mehr als zwei Flächen an einer Kante – hier geht es nicht.',
};

function say(md) {
  maskStatus(`Bevel: Breite ${(Math.min(md.w, md.used ?? md.w) * 1000).toFixed(1)} mm, ${md.n} ${md.n === 1 ? 'Segment' : 'Segmente'}. `
    + 'Maus: Breite, Mausrad: Segmente, Klick: übernehmen.');
}
function apply(md) {
  restore(md.m, md.before);
  mk.selPts = new Set(md.marks);
  const r = applyBevel(md.m, md.sel, md.w, md.n);
  md.ok = !r.error;
  if (r.error) { restore(md.m, md.before); maskStatus(ERR[r.error], true); } else { mk.selPts = r.strip; md.made = r.made; md.used = r.w; say(md); }
  mk.dirty.add(md.m.id);
}

export function startBevel() {
  const m = maskById(mk.sel);
  if (!m) return;
  const sel = selectedEdges(m, mk.selPts);
  if (!sel.size) { maskStatus(ERR.none, true); return; }
  const pts = [...new Set([...sel].flatMap((k) => k.split(',').map(Number)))];
  const c = pts.reduce((a, i) => a.add(m.v[i]), new THREE.Vector3()).multiplyScalar(1 / pts.length);
  const mean = [...sel].reduce((s, k) => { const [a, b] = k.split(',').map(Number); return s + m.v[a].distanceTo(m.v[b]); }, 0) / sel.size;
  const [cx, cy] = screenOf(c);
  const d0 = Math.max(20, Math.hypot((mk.mouse?.clientX ?? cx) - cx, (mk.mouse?.clientY ?? cy) - cy));
  const w = 0.15 * mean;  // the start: a narrow strip; the mouse makes it wider or narrower from there
  mk.modal = { kind: 'bevel', m, before: snapshot(m), sel, marks: new Set(mk.selPts), cx, cy, k: w / d0, w, n: mk.bevelSegs };
  apply(mk.modal);
  if (!mk.modal.ok) mk.modal = null;  // nothing to bevel here (border edges, a junction): it does not start, the message stays
  updateMaskBar();
}

export function bevelMove(ev) {
  const md = mk.modal;
  md.w = Math.hypot(ev.clientX - md.cx, ev.clientY - md.cy) * md.k;
  apply(md);
}
function setSegs(n) {
  const md = mk.modal;
  md.n = Math.max(1, Math.min(MAX, n));
  mk.bevelSegs = md.n;
  apply(md);
}
export function bevelKey(e) {  // keys while the bevel runs; true = handled
  const md = mk.modal;
  if (e.key === '+' || e.key === 'PageUp' || e.code === 'NumpadAdd') { setSegs(md.n + 1); return true; }
  if (e.key === '-' || e.key === 'PageDown' || e.code === 'NumpadSubtract') { setSegs(md.n - 1); return true; }
  if (/^[1-9]$/.test(e.key)) { setSegs(Number(e.key)); return true; }
  return false;
}

export function bevelConfirm(md) {
  if (!md.ok) { restore(md.m, md.before); mk.selPts = md.marks; mk.dirty.add(md.m.id); updateMaskBar(); return; }
  pushHistory(md.m, md.before);
  saveMask(md.m);
  mk.dirty.add(md.m.id);
  renderFolders();
  maskStatus(`Bevel: ${md.made} neue Flächen, ${md.n} ${md.n === 1 ? 'Segment' : 'Segmente'}.`);
  updateMaskBar();
}
export function bevelCancel(md) {
  restore(md.m, md.before);
  mk.selPts = md.marks;
  mk.dirty.add(md.m.id);
}

vp.addEventListener('wheel', (e) => {  // the wheel sets the rows instead of zooming (as in Blender)
  if (mk.modal?.kind !== 'bevel') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  setSegs(mk.modal.n + (e.deltaY < 0 ? 1 : -1));
}, { capture: true, passive: false });
