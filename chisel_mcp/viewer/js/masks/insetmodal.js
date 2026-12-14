// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- I: Inset Faces while the mouse moves (inset.js does the geometry). It starts at 0 and the mouse makes it
// wider or narrower, Shift finer; typing a number sets the width in millimetres. I again switches between one
// region and every face on its own ("Individual"). A click or Enter keeps it, Esc or a right click goes back.
import * as THREE from 'three';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { pushHistory, restore, snapshot } from './edit.js';
import { extrudeInput } from './extruderegion.js';
import { insetFaces, setInset } from './inset.js';
import { saveMask } from './save.js';
import { clearElements, selectionFor, setElements } from './selection.js';
import { maskById } from './state.js';
import { camera, controls, mk, renderer } from '../scene.js';

function say(md) {
  const input = md.number == null ? 'Links/rechts: Breite · Shift: fein · Zahl: mm' : `Eingabe: ${md.number || '…'} mm`;
  maskStatus(`Einfügen ${(md.t * 1000).toFixed(2)} mm · ${md.individual ? 'jede Fläche einzeln' : 'als Region'} · ${input} · I: ${md.individual ? 'als Region' : 'einzeln'} · Enter: übernehmen`);
}
function build(md) {  // the topology for region or individual, from the faces as they were
  restore(md.m, md.before);
  md.plan = insetFaces(md.m, md.faces, md.individual);
  if (!md.plan) {
    mk.modal = null;
    controls.enabled = true;
    mk.dirty.add(md.m.id);
    maskStatus('Die Auswahl berührt sich an einem Punkt. Die Bereiche einzeln einsetzen.', true);
    return;
  }
  apply(md);
}
function apply(md) {
  setInset(md.m, md.plan, md.t);
  mk.dirty.add(md.m.id);
  say(md);
}

export function startInset() {
  const m = maskById(mk.sel);
  if (!m) return;
  const { faces } = extrudeInput(m);
  if (!faces.length) { maskStatus('I setzt Flächen ein: erst Flächen wählen (oder alle Punkte einer Fläche).', true); return; }
  const ex = selectionFor(m);
  const c = [...new Set(faces.flatMap((fi) => m.faces[fi]))].reduce((a, i) => a.add(m.v[i]), new THREE.Vector3())
    .multiplyScalar(1 / new Set(faces.flatMap((fi) => m.faces[fi])).size);
  const ndc = c.clone().project(camera);
  const side = ndc.clone();
  side.x += 2 / renderer.domElement.getBoundingClientRect().width;
  const perPixel = side.unproject(camera).distanceTo(c);
  mk.modal = { kind: 'inset', m, before: snapshot(m), c, faces, individual: false, t: 0, number: null, perPixel,
    lastX: mk.mouse.clientX, sel: new Set(mk.selPts),
    elements: ex ? { selected: new Set(ex.selected), anchor: ex.anchor, loose: new Set(ex.loose) } : null };
  controls.enabled = false;
  build(mk.modal);
  updateMaskBar();
}

export function setInsetWidth(md,mm) {
  md.number = String(mm);
  md.t = mm / 1000;
  apply(md);
}

export function insetMove(ev) {
  const md = mk.modal;
  const dx = ev.clientX - md.lastX;
  md.lastX = ev.clientX;
  if (md.number != null || !dx) return;
  md.t = Math.max(0, md.t + dx * md.perPixel * (ev.shiftKey ? 0.1 : 1));
  apply(md);
}

export function insetKey(e) {  // keys while the inset runs; true = handled
  const md = mk.modal;
  if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    md.individual = !md.individual;
    build(md);
    return true;
  }
  const typing = md.number != null;
  if (/^[0-9]$/.test(e.key) || ((e.key === '.' || e.key === ',') && !(md.number || '').includes('.'))) {
    md.number = (md.number || '') + (/[0-9]/.test(e.key) ? e.key : '.');
  } else if (e.key === 'Backspace' && typing) {
    md.number = md.number.slice(0, -1);
    if (!md.number) md.number = null;
  } else return false;
  const mm = parseFloat(md.number);
  if (md.number == null) md.t = md.entryStart ?? md.t;
  else { if (!typing) md.entryStart = md.t; md.t = Number.isFinite(mm) ? mm / 1000 : 0; }
  apply(md);
  return true;
}

export function insetConfirm(md) {
  const m = md.m;
  if (!(md.t > 0)) { insetCancel(md); maskStatus('Einfügen: Breite 0, nichts geändert.'); updateMaskBar(); return; }
  pushHistory(m, md.before);
  saveMask(m);
  mk.dirty.add(m.id);
  renderFolders();
  // afterwards the inner faces are selected, as in Blender
  if (mk.selMode === 'f') setElements(m, md.plan.faces);
  else { clearElements(); mk.selPts = new Set(md.plan.faces.flatMap((fi) => m.faces[fi])); }
  const n = md.plan.faces.length;
  maskStatus(`Eingefügt: ${n} ${n === 1 ? 'Fläche' : 'Flächen'}, ${(md.t * 1000).toFixed(2)} mm${md.individual ? ', einzeln' : ''}.`);
  updateMaskBar();
}

export function insetCancel(md) {
  restore(md.m, md.before);
  if (md.elements) setElements(md.m, md.elements.selected, md.elements.anchor, md.elements.loose);
  else mk.selPts = new Set(md.sel);
  mk.dirty.add(md.m.id);
}
