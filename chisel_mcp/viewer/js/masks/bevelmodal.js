// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Ctrl+B: drag horizontally from the current pointer or enter the offset in millimetres. A click or Enter
// keeps it, Esc or a right click goes back.
// Ctrl+B makes a bevel MODIFIER (modifiers.js): the cage stays sharp, Blender draws the rounding as a preview and
// makes it real only at "Netz erzeugen" or "Anwenden". An edge that already has a bevel changes that one.
// Ctrl+Shift+B is the older bevel ON THE FORM: new rows of points laid onto the model, at once part of the cage.
import * as THREE from 'three';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { applyBevel, selectedEdges } from './bevel.js';
import { pushHistory, restore, snapshot } from './edit.js';
import { selectionFor, setElements } from './selection.js';
import { saveMask, saveModifiers } from './save.js';
import { ekey, maskById } from './state.js';
import { bevelTargets } from './editguard.js';
import { modOf } from './modifiers.js';
import { edgesOf } from './pick.js';
import { camera, mk, renderer, vp } from '../scene.js';

const MAX = 12;
mk.bevelSegs = 1;  // remembered for the next Ctrl+B
const ERR = {
  none: 'Bevel: erst Kanten markieren.',
  border: 'Bevel: Randkanten (nur eine Fläche) lassen sich wie in Blender nicht beveln.',
  junction: 'Bevel: an einem Punkt treffen sich mehr als zwei markierte Kanten – das geht noch nicht.',
  fan: 'Bevel: an einem Punkt hängen mehr als zwei Flächen an einer Kante – hier geht es nicht.',
};

const made = (md) => (md.limit != null && md.limit < md.w ? md.limit : md.w);  // what Blender can make of md.w
const widthText = (md) => (made(md) < md.w
  ? `${(made(md) * 1000).toFixed(2)} mm (Maximum; angefordert ${(md.w * 1000).toFixed(2)} mm)` : `${(md.w * 1000).toFixed(2)} mm`);
function say(md) {
  if (md.modifier) {
    if (md.excludeMode) { maskStatus('Bevel-Kanten anklicken zum Ausnehmen oder Wiederaufnehmen.'); return; }
    if (md.skipped) { maskStatus('Bevel: geschützte, verborgene oder ungeeignete Kanten ausgelassen.'); return; }
    const input = md.number == null ? 'Links/rechts: Breite · Shift: fein · B: mm-Eingabe' : `Eingabe: ${md.number || '…'} mm · B: zurück zur Maus`;
    maskStatus(`Bevel-Modifier ${widthText(md)} · ${md.n} Seg. (Vorschau von Blender) · ${input} · Rad/±: Segmente · Enter: übernehmen`);
    return;
  }
  const limit = md.w > md.used ? ` (Maximum; angefordert ${(md.w * 1000).toFixed(2)} mm)` : '';
  const input = md.number == null ? 'Links/rechts: Offset · Shift: fein · B: mm-Eingabe'
    : `Eingabe: ${md.number || '…'} mm · B: zurück zur Maus`;
  maskStatus(`Offset ${(md.used * 1000).toFixed(2)} mm${limit} · ${md.n} Seg. · ${input} · Rad/±: Segmente · Enter: übernehmen`);
}
function preview(md) {  // the modifier while it runs: the others as they are, this one with the current values
  md.used = md.w;
  const mods = (md.m.modifiers || []).map((x, i) => (i === md.index ? null : { ...x, edges: x.edges.filter(([a, b]) => !md.sel.has(ekey(a, b))) }))
    .filter((x) => x && x.edges.length);
  md.mod = { type: 'bevel', edges: md.edges, width: md.w, segments: md.n, show: true, miter_inner: md.miter_inner };
  const at = md.index < 0 ? mods.length : Math.min(md.index,mods.length);
  mk.modPreview = { id:md.m.id, mods:md.w > 0 ? [...mods.slice(0,at),md.mod,...mods.slice(at)] : mods, rest:mods };
  mk.dirty.add(md.m.id);
  md.ok = true;
  say(md);
}
function apply(md) {
  if (md.modifier) { preview(md); return; }
  restore(md.m, md.before);
  mk.selPts = new Set(md.marks);
  if (md.w === 0) {
    md.ok = true;
    md.used = 0;
    mk.dirty.add(md.m.id);
    say(md);
    return;
  }
  const r = applyBevel(md.m, md.sel, md.w, md.n);
  md.ok = !r.error;
  if (r.error) { restore(md.m, md.before); maskStatus(ERR[r.error], true); } else { mk.selPts = r.strip; md.made = r.made; md.used = r.w; say(md); }
  mk.dirty.add(md.m.id);
}

export function startBevel(onForm = false) {
  const m = maskById(mk.sel);
  if (!m) return;
  if (!onForm) { startModifier(m); return; }
  const explicit = mk.selMode === 'e' ? selectionFor(m) : null;
  const edgeIds = mk.selMode === 'e' ? explicit?.selected || new Set() : null;
  const sel = selectedEdges(m, mk.selPts, edgeIds);
  if (m.isolation || m.edit_guard) {
    const safe=bevelTargets(m,sel);
    for (const key of sel) if (!safe.has(key)) sel.delete(key);
    if (!sel.size) { maskStatus('Bevel berührt geschützte oder verborgene Geometrie.',true); return; }
  }
  if (!sel.size) { maskStatus(ERR.none, true); return; }
  const pts = [...new Set([...sel].flatMap((k) => k.split(',').map(Number)))];
  const c = pts.reduce((a, i) => a.add(m.v[i]), new THREE.Vector3()).multiplyScalar(1 / pts.length);
  const mean = [...sel].reduce((s, k) => { const [a, b] = k.split(',').map(Number); return s + m.v[a].distanceTo(m.v[b]); }, 0) / sel.size;
  const ndc = c.clone().project(camera);
  const adjacent = ndc.clone();
  adjacent.x += 2 / renderer.domElement.getBoundingClientRect().width;
  const perPixel = adjacent.unproject(camera).distanceTo(c);
  const w = 0.15 * mean;  // the start: a narrow strip; the mouse makes it wider or narrower from there
  mk.modal = { kind: 'bevel', m, before: snapshot(m), sel, marks: new Set(mk.selPts), explicit,
    lastX: mk.mouse.clientX, perPixel, number: null, w, n: mk.bevelSegs };
  apply(mk.modal);
  if (!mk.modal.ok) { bevelCancel(mk.modal); mk.modal = null; }
  updateMaskBar();
}

export function bevelMove(ev) {
  const md = mk.modal;
  const dx = ev.clientX - md.lastX;
  md.lastX = ev.clientX;
  if (md.excludeMode || md.number != null || !dx) return;
  // past Blender's limit the mouse moves from what is made, not from the requested width: no dead stretch back
  const from = md.modifier ? made(md) : md.used;
  md.w = Math.max(0, from + dx * md.perPixel * (ev.shiftKey ? 0.1 : 1));
  apply(md);
}
export function setInnerMiter(md, value) {
  if (md !== mk.modal || !md.modifier) return;
  md.miter_inner = value;
  md.limit = null;
  preview(md);
}
export function setBevelWidth(md,mm) {
  md.number = String(mm);
  md.w = mm / 1000;
  apply(md);
}
export function setSegs(n) {
  const md = mk.modal;
  md.n = Math.max(1, Math.min(MAX, n));
  mk.bevelSegs = md.n;
  apply(md);
}
export function bevelKey(e) {  // keys while the bevel runs; true = handled
  const md = mk.modal;
  if (e.key === '+' || e.key === 'PageUp' || e.code === 'NumpadAdd') { setSegs(md.n + 1); return true; }
  if (e.key === '-' || e.key === 'PageDown' || e.code === 'NumpadSubtract') { setSegs(md.n - 1); return true; }
  if (e.key.toLowerCase() === 'b' && !e.ctrlKey && !e.metaKey) {
    md.number = md.number == null ? '' : null;
    md.entryStart = md.used;
    say(md);
    return true;
  }
  if (md.number != null) {
    if (e.key === 'Backspace') md.number = md.number.slice(0, -1);
    else if (/^[0-9]$/.test(e.key) && md.number.length < 15) md.number += e.key;
    else if ((e.key === '.' || e.key === ',') && !md.number.includes('.')) md.number += '.';
    else return false;
    const mm = parseFloat(md.number);
    md.w = Number.isFinite(mm) ? mm / 1000 : md.entryStart;
    apply(md);
    return true;
  }
  if (/^[1-9]$/.test(e.key)) { setSegs(Number(e.key)); return true; }
  return false;
}

export function modifierInput(m) {
  const explicit = mk.selMode === 'e' ? selectionFor(m) : null;
  const sel = selectedEdges(m, mk.selPts, mk.selMode === 'e' ? explicit?.selected || new Set() : null);
  const all = edgesOf(m);
  const allowed = m.edit_guard ? bevelTargets(m,sel) : new Set(sel);
  for (const key of allowed) {
    if ((m.isolation && !m.isolation.e.has(key)) || all.get(key)?.length!==2) allowed.delete(key);
  }
  if (sel.size && ![...sel].some(k=>all.get(k)?.length===2)) return {error:ERR.border};
  if (sel.size && !allowed.size) return {error:'Bevel berührt geschützte oder verborgene Geometrie.'};
  const error = sel.size ? null : ERR.none;
  return { explicit, sel:allowed, skipped:sel.size-allowed.size, error };
}
export function toggleBevelEdge(md,edge) {
  if (!edge) return;
  const key=ekey(edge.a,edge.b);
  if (!md.sel.has(key)) return;
  if (!md.excluded.delete(key)) {
    if (md.edges.length===1) { maskStatus('Mindestens eine Bevel-Kante beibehalten.',true); return; }
    md.excluded.add(key);
  }
  md.edges=[...md.sel].filter(k=>!md.excluded.has(k)).map(k=>k.split(',').map(Number));
  md.limit=null;
  preview(md);
}
function startModifier(m) {
  const { explicit, sel, skipped, error } = modifierInput(m);
  if (error) { maskStatus(error, true); return; }
  const index = modOf(m, sel);  // an edge with a bevel already: change that one, with its edges
  const old = index >= 0 ? m.modifiers[index] : null;
  if (old && m.isolation && old.edges.some(([a,b])=>!m.isolation.e.has(ekey(a,b)))) {
    maskStatus('Dieser Modifier enthält ausgeblendete Kanten. Erst alles zeigen.',true); return;
  }
  const keys = new Set([...sel, ...(old ? old.edges.map(([a, b]) => ekey(a, b)) : [])]);
  const edges = [...keys].map((k) => k.split(',').map(Number));
  const c = edges.flat().reduce((a, i) => a.add(m.v[i]), new THREE.Vector3()).multiplyScalar(1 / (2 * edges.length));
  const ndc = c.clone().project(camera);
  const adjacent = ndc.clone();
  adjacent.x += 2 / renderer.domElement.getBoundingClientRect().width;
  const perPixel = adjacent.unproject(camera).distanceTo(c);
  mk.modal = { kind: 'bevel', modifier: true, m, sel: keys, edges, index, explicit, skipped, excluded:new Set(), marks: new Set(mk.selPts),
    lastX: mk.mouse.clientX, perPixel, number: null, limit: null, miter_inner: old?.miter_inner ?? 'SHARP', n: old ? old.segments : mk.bevelSegs,
    // a new bevel starts at nothing and grows with the mouse (a start at 15 % of the edges asked for more room
    // than narrow faces have); an existing one keeps its width
    w: old ? old.width : 0 };
  apply(mk.modal);
  updateMaskBar();
}
function modifierConfirm(md) {
  const m = md.m;
  const before = snapshot(m);
  const rest = mk.modPreview?.rest || [];
  mk.modPreview = null;
  if (!md.w) { bevelCancel(md); updateMaskBar(); return; }
  const at = md.index >= 0 ? Math.min(md.index, rest.length) : rest.length;
  m.modifiers = [...rest.slice(0, at), md.mod, ...rest.slice(at)];
  pushHistory(m, {...before,modifiersOnly:true});
  mk.dirty.add(m.id);
  saveModifiers(m);
  renderFolders();
  maskStatus(`Bevel-Modifier: ${md.edges.length} ${md.edges.length === 1 ? 'Kante' : 'Kanten'}, ${widthText(md)}, ${md.n} ${md.n === 1 ? 'Segment' : 'Segmente'}. Echt erst bei „Netz erzeugen“ oder „Anwenden“.`);
  updateMaskBar();
}
export function bevelConfirm(md) {
  if (md.modifier) { modifierConfirm(md); return; }
  if (!md.ok || !md.used) { bevelCancel(md); updateMaskBar(); return; }
  pushHistory(md.m, md.before);
  if (saveMask(md.m)===false) { updateMaskBar();return; }
  mk.dirty.add(md.m.id);
  renderFolders();
  maskStatus(`Bevel: ${md.made} neue Flächen, ${md.n} ${md.n === 1 ? 'Segment' : 'Segmente'}.`);
  updateMaskBar();
}
export function bevelCancel(md) {
  if (md.modifier) {
    mk.modPreview = null;
    if (md.explicit) setElements(md.m, md.explicit.selected, md.explicit.anchor, md.explicit.loose);
    else mk.selPts = md.marks;
    mk.dirty.add(md.m.id);
    return;
  }
  restore(md.m, md.before);
  if (md.explicit) setElements(md.m, md.explicit.selected, md.explicit.anchor, md.explicit.loose);
  else mk.selPts = md.marks;
  mk.dirty.add(md.m.id);
}

// Blender's answer for this Ctrl+B: below the width it was asked for, clamp_overlap stopped at the room the
// faces leave (the limit); at the full width the limit is at least that far
window.addEventListener('chisel-modpreview', ({ detail }) => {
  const md = mk.modal;
  if (md?.kind !== 'bevel' || !md.modifier || detail.m !== md.m) return;
  const i = detail.mods.findIndex((x) => x.edges === md.edges);
  const got = detail.widths[i];
  if (i < 0 || got == null) return;
  const asked = detail.mods[i].width;
  if (got < asked - 1e-7) md.limit = got;
  else if (md.limit != null && md.limit < asked) md.limit = null;
  say(md);
});

vp.addEventListener('wheel', (e) => {  // the wheel sets the rows instead of zooming (as in Blender)
  if (mk.modal?.kind !== 'bevel') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  setSegs(mk.modal.n + (e.deltaY < 0 ? 1 : -1));
}, { capture: true, passive: false });
