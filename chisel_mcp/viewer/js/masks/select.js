// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- selection and the Blender style edits on it: G move (G G slides along the edges), S scale, E extrude a
// border edge, Ctrl+right click extrude to the cursor, M merge, J connect, X delete, B box, C circle, L linked,
// Alt+click edge loop. Every move keeps the points on the surface; with "Spiegeln" the partner points follow.
// While such an action runs (mk.modal) a left click confirms it, Esc or a right click cancels it.
import * as THREE from 'three';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { cleanFaces, compact, connectPoints, dragExtrude, mergeVertex, moveVertex, pushHistory, restore, snapshot, startExtrude } from './edit.js';
import { edgesOf, screenOf } from './pick.js';
import { saveMask } from './save.js';
import { ekey, maskById } from './state.js';
import { axisMove } from './axis.js';
import { bevelCancel, bevelConfirm, bevelKey, bevelMove } from './bevelmodal.js';
import { loopCancel, loopConfirm, loopKey, loopMove } from './loopcut.js';
import { dropSnaps, extrudeSnaps, snapField, snapGroup, snapMark } from './snap.js';
import { isMid, onMiddle, rayFrom, surfSnap, surfaceHit } from './surface.js';
import { raycaster } from '../notes.js';
import { camera, controls, mk, vp } from '../scene.js';

mk.selPts = new Set();
mk.modal = null;
mk.mouse = { clientX: 0, clientY: 0 };
mk.circleR = 30;

const cur = () => maskById(mk.sel);
function redraw(m) { mk.dirty.add(m.id); updateMaskBar(); }
function finish(m, before, text) {
  pushHistory(m, before);
  saveMask(m);
  redraw(m);
  renderFolders();
  if (text) maskStatus(text);
}

// -------------------------------------------------------------------------------------------------- selecting
export function clearSel() { if (mk.selPts.size) { mk.selPts.clear(); if (mk.sel) redraw(cur()); } }
export function selectPoint(i, add) {
  const m = cur();
  if (!m) return;
  if (!add) { mk.selPts.clear(); mk.selPts.add(i); } else if (mk.selPts.has(i)) mk.selPts.delete(i); else mk.selPts.add(i);
  redraw(m);
}
export function selectEdge(ed, add) {  // Kante mode: both ends of the edge
  const m = cur();
  if (!m || !ed) return;
  const both = mk.selPts.has(ed.a) && mk.selPts.has(ed.b);
  if (!add) mk.selPts.clear();
  if (add && both) { mk.selPts.delete(ed.a); mk.selPts.delete(ed.b); } else { mk.selPts.add(ed.a); mk.selPts.add(ed.b); }
  redraw(m);
}
export function selectFace(fi, add) {  // Flaeche mode: all corners of the face
  const m = cur();
  const f = m?.faces[fi];
  if (!f) return;
  const all = f.every((i) => mk.selPts.has(i));
  if (!add) mk.selPts.clear();
  for (const i of f) { if (add && all) mk.selPts.delete(i); else mk.selPts.add(i); }
  redraw(m);
}
export function selectAll(how) {  // 'all' | 'none' | 'invert'
  const m = cur();
  if (!m) return;
  const next = new Set();
  if (how === 'all') m.v.forEach((_, i) => next.add(i));
  if (how === 'invert') m.v.forEach((_, i) => { if (!mk.selPts.has(i)) next.add(i); });
  mk.selPts = next;
  redraw(m);
}
function shown(m) {  // drawn position and visibility of every point (what you see is what you select)
  const view = mk.views.get(m.id);
  const vpos = view?.userData.vpos?.length === m.v.length ? view.userData.vpos : m.v;
  const vis = view?.userData.vis?.length === m.v.length ? view.userData.vis : null;
  return { vpos, vis };
}
function selectWhere(test, remove) {
  const m = cur();
  if (!m) return 0;
  const { vpos, vis } = shown(m);
  let n = 0;
  vpos.forEach((p, i) => {
    if (vis && !vis[i]) return;
    const [x, y, z] = screenOf(p);
    if (z > 1 || !test(x, y)) return;
    if (remove) mk.selPts.delete(i); else mk.selPts.add(i);
    n++;
  });
  redraw(m);
  return n;
}
function neighbours(m) {
  const nb = m.v.map(() => new Set());
  for (const f of m.faces) for (let k = 0; k < f.length; k++) { const a = f[k]; const b = f[(k + 1) % f.length]; nb[a].add(b); nb[b].add(a); }
  return nb;
}
export function selectLinked(i, add) {
  const m = cur();
  if (!m || i < 0) return;
  const nb = neighbours(m);
  if (!add) mk.selPts.clear();
  const todo = [i];
  const seen = new Set([i]);
  while (todo.length) { const x = todo.pop(); mk.selPts.add(x); for (const y of nb[x]) if (!seen.has(y)) { seen.add(y); todo.push(y); } }
  redraw(m);
}
// an edge loop: across a point with four edges the loop goes on along the edge that shares no face with the
// one it came from; on the border it follows the border; at a pole (3 or 5+ edges inside) it stops
export function loopFrom(m, a, b) {
  const nb = neighbours(m);
  const edges = edgesOf(m);
  const border = (x, y) => (edges.get(ekey(x, y)) || []).length === 1;
  const next = (x, y) => {
    const near = new Set();
    for (const f of m.faces) {
      const p = f.indexOf(x); const q = f.indexOf(y);
      if (p >= 0 && q >= 0 && ((p + 1) % f.length === q || (q + 1) % f.length === p)) f.forEach((z) => near.add(z));
    }
    const cand = [...nb[y]].filter((c) => !near.has(c));
    if (border(x, y)) {
      const along = [...nb[y]].filter((c) => c !== x && border(y, c));
      return along.length === 1 ? along[0] : -1;
    }
    return cand.length === 1 && nb[y].size === 4 ? cand[0] : -1;
  };
  const out = [a, b];
  const walk = (x, y, list) => {
    for (let guard = 0; guard < m.v.length; guard++) {
      const z = next(x, y);
      if (z < 0 || z === out[0] || list.includes(z)) return z === out[0];
      list.push(z);
      x = y; y = z;
    }
    return false;
  };
  const fwd = [];
  const closed = walk(a, b, fwd);
  out.push(...fwd);
  if (!closed) { const back = []; walk(b, a, back); out.unshift(...back.reverse()); }
  return out;
}
export function selectLoop(ed, add) {
  const m = cur();
  if (!m || !ed) return;
  if (!add) mk.selPts.clear();
  for (const i of loopFrom(m, ed.a, ed.b)) mk.selPts.add(i);
  redraw(m);
}

// -------------------------------------------------------------------------------------- modal move and scale
function planeHit(ev, c) {  // the mouse ray against the plane through c facing the camera
  rayFrom(ev);
  const n = camera.getWorldDirection(new THREE.Vector3());
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, c);
  return raycaster.ray.intersectPlane(plane, new THREE.Vector3()) || c.clone();
}
function drivers(m) {  // the selected points that move themselves (a selected mirror partner just follows)
  return [...mk.selPts].filter((i) => m.v[i] && !(m.mirror && m.mir[i] !== i && mk.selPts.has(m.mir[i]) && m.v[i].x < 0));
}
function centroid(m, idx) {
  const c = new THREE.Vector3();
  for (const i of idx) c.add(m.v[i]);
  return c.multiplyScalar(1 / Math.max(idx.length, 1));
}
function place(m, i, p) { moveVertex(m, i, m.mirror && isMid(m, i) ? onMiddle(p) : surfSnap(p).p); }
function keepSel(m, fn) {  // merging renumbers the points: choose again what sits where the chosen ones were
  const at = [...mk.selPts].filter((i) => m.v[i]).map((i) => m.v[i].clone());
  fn();
  mk.selPts = new Set(m.v.map((p, i) => (at.some((q) => q.distanceToSquared(p) < 1e-12) ? i : -1)).filter((i) => i >= 0));
}
function needSel(m, n = 1) {
  if (m && mk.selPts.size >= n) return true;
  maskStatus(n > 1 ? `Dafür ${n} Punkte auswählen (Klick, Umschalt+Klick, A, B, C, L, Alt+Klick).` : 'Erst Punkte auswählen (Klick, Umschalt+Klick, A, B, C, L, Alt+Klick).', true);
  return false;
}
function begin(modal) {
  mk.modal = modal;
  controls.enabled = false;
  updateMaskBar();
}
export function startGrab(fromDrag = false, axis = null) {  // axis: 'x' / 'y' / 'z' locked from the start (gizmo arrow)
  const m = cur();
  if (!needSel(m)) return;
  const idx = drivers(m);
  const c = centroid(m, [...mk.selPts]);
  begin({ kind: 'grab', m, before: snapshot(m), idx, orig: idx.map((i) => m.v[i].clone()), c,
    start: planeHit(mk.mouse, c), sx: mk.mouse.clientX, sy: mk.mouse.clientY, fromDrag, axis });
}
export function startScale() {
  const m = cur();
  if (!needSel(m, 2)) return;
  const idx = drivers(m);
  const c = centroid(m, [...mk.selPts]);
  const [cx, cy] = screenOf(c);
  begin({ kind: 'scale', m, before: snapshot(m), idx, orig: idx.map((i) => m.v[i].clone()), c, cx, cy,
    d0: Math.max(Math.hypot(mk.mouse.clientX - cx, mk.mouse.clientY - cy), 10) });
}
function toSlide(md) {  // G pressed again: each point glides along one of its edges (not towards another selected one)
  const m = md.m;
  md.idx.forEach((i, k) => m.v[i].copy(md.orig[k]));
  const nb = neighbours(m);
  md.kind = 'slide';
  md.nb = md.idx.map((i) => [...nb[i]].filter((j) => !mk.selPts.has(j)).map((j) => ({ j, p: m.v[j].clone() })));
  updateMaskBar();
}
export function modalMove(ev) {
  const md = mk.modal;
  if (!md) return;
  if (md.kind === 'loopcut') { loopMove(ev); return; }
  if (md.kind === 'bevel') { bevelMove(ev); return; }
  if (md.kind === 'circle') { circleCursor(ev); if (ev.buttons & 1) paintCircle(ev, ev.shiftKey); return; }
  if (md.kind === 'box') { if (md.x0 != null) boxRect(md, ev); return; }
  const m = md.m;
  if (md.kind === 'grab') {
    const d = md.axis ? axisMove(ev, { clientX: md.sx, clientY: md.sy }, md.c, md.axis) : planeHit(ev, md.c).sub(md.start);
    // snapping has priority: the moving point nearest to a target lands on it (Ctrl held: no snapping). The
    // targets are taken once, before anything moved, so the points shared with a neighbour are known.
    md.field ||= snapField(m, new Set([...mk.selPts].flatMap((i) => [i, m.mir[i]])));
    md.idx.forEach((i, k) => place(m, i, md.orig[k].clone().add(d)));
    md.snap = ev.ctrlKey ? null : snapGroup(m, md.idx, md.field, place);
    snapMark(md.snap);
  } else if (md.kind === 'scale') {
    const f = Math.hypot(ev.clientX - md.cx, ev.clientY - md.cy) / md.d0;
    md.idx.forEach((i, k) => place(m, i, md.c.clone().add(md.orig[k].clone().sub(md.c).multiplyScalar(f))));
    maskStatus(`Skalieren: ${f.toFixed(2)}×`);
  } else if (md.kind === 'slide') {
    const dx = ev.clientX - md.sx; const dy = ev.clientY - md.sy;
    md.idx.forEach((i, k) => {
      const [ox, oy] = screenOf(md.orig[k]);
      let best = null; let bs = 0;
      for (const n of md.nb[k]) {
        const [nx, ny] = screenOf(n.p);
        const ex = nx - ox; const ey = ny - oy; const L2 = ex * ex + ey * ey;
        if (L2 < 1) continue;
        const t = (dx * ex + dy * ey) / L2;
        if (t > bs) { bs = t; best = n; }
      }
      place(m, i, best ? md.orig[k].clone().lerp(best.p, Math.min(bs, 0.98)) : md.orig[k]);
    });
  } else if (md.kind === 'extrude') {
    dragExtrude(m, md.ex, planeHit(ev, md.c).sub(md.start).add(md.c));
    md.snaps = ev.ctrlKey ? [] : extrudeSnaps(m, md.ex);
    snapMark(md.snaps[1] || md.snaps[0] || null);
  }
  mk.dirty.add(m.id);
}
export function confirmModal() {
  const md = mk.modal;
  if (!md) return;
  mk.modal = null;
  controls.enabled = true;
  if (md.kind === 'box' || md.kind === 'circle') { hideOverlays(); updateMaskBar(); return; }
  if (md.kind === 'loopcut') { loopConfirm(md); return; }
  if (md.kind === 'bevel') { bevelConfirm(md); return; }
  const m = md.m;
  if (md.kind === 'extrude') { mk.selPts = new Set([md.ex.a2, md.ex.b2]); }
  const snaps = md.kind === 'grab' ? [md.snap] : md.kind === 'extrude' ? md.snaps || [] : [];
  if (snaps.some(Boolean)) keepSel(m, () => dropSnaps(m, snaps));
  snapMark(null);
  const text = { grab: 'Verschoben.', scale: 'Skaliert.', slide: 'Entlang der Kanten verschoben.', extrude: 'Herausgezogen.' }[md.kind];
  finish(m, md.before, text);
}
export function cancelModal() {
  const md = mk.modal;
  if (!md) return false;
  mk.modal = null;
  controls.enabled = true;
  hideOverlays();
  if (md.kind === 'loopcut') loopCancel(md);
  if (md.kind === 'bevel') bevelCancel(md);
  snapMark(null);
  if (md.before) { restore(md.m, md.before); redraw(md.m); if (md.kind === 'extrude') mk.selPts = new Set(md.sel); }
  updateMaskBar();
  maskStatus('Abgebrochen.');
  return true;
}
export function modalKey(e) {  // keys while an action runs; true = handled
  const md = mk.modal;
  if (!md) return false;
  if (e.key === 'Escape') { cancelModal(); return true; }
  if (e.key === 'Enter') { confirmModal(); return true; }
  if (md.kind === 'loopcut' && loopKey(e)) return true;
  if (md.kind === 'bevel' && bevelKey(e)) return true;
  if (md.kind === 'grab' && e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.altKey) { toSlide(md); return true; }
  const k = e.key.toLowerCase();
  if (md.kind === 'grab' && (k === 'x' || k === 'y' || k === 'z') && !e.ctrlKey && !e.altKey) {  // lock an axis, again = free
    md.axis = md.axis === k ? null : k;
    modalMove(mk.mouse);
    maskStatus(md.axis ? `Verschieben entlang ${k.toUpperCase()}` : 'Verschieben frei');
    return true;
  }
  return true;  // everything else waits until the action is done
}

// -------------------------------------------------------------------------------- extrude, merge, connect, delete
function selectedBorderEdge(m) {
  const edges = edgesOf(m);
  const hits = [];
  for (const [k, fs] of edges) {
    if (fs.length !== 1) continue;
    const [a, b] = k.split(',').map(Number);
    if (mk.selPts.has(a) && mk.selPts.has(b)) hits.push([a, b]);
  }
  if (m.mirror && hits.length === 2) {  // the edge and its mirror image count as one
    const [p, q] = hits;
    if (ekey(m.mir[p[0]], m.mir[p[1]]) === ekey(q[0], q[1])) return [m.v[p[0]].x + m.v[p[1]].x >= 0 ? p : q];
  }
  return hits;
}
export function startExtrudeSel() {
  const m = cur();
  if (!needSel(m, 2)) return;
  const hits = selectedBorderEdge(m);
  if (hits.length !== 1) {
    maskStatus(hits.length ? 'E zieht eine Randkante heraus: genau zwei benachbarte Randpunkte wählen.' : 'Die gewählten Punkte bilden keine Randkante.', true);
    return;
  }
  const before = snapshot(m);
  const sel = [...mk.selPts];
  const [a, b] = hits[0];
  const c = m.v[a].clone().lerp(m.v[b], 0.5);
  const ex = startExtrude(m, a, b, c);
  begin({ kind: 'extrude', m, before, ex, c, sel, start: planeHit(mk.mouse, c) });
}
export function extrudeToCursor(e) {  // Ctrl+right click: the selected border edge grows a quad up to the click (a strip)
  const m = cur();
  if (!m) return;
  const hits = selectedBorderEdge(m);
  if (hits.length !== 1) { maskStatus('Strg+Rechtsklick zieht die gewählte Randkante bis zur Maus: erst zwei benachbarte Randpunkte wählen.', true); return; }
  const hit = surfaceHit(e);
  if (!hit) { maskStatus('Direkt auf das Modell klicken.', true); return; }
  const before = snapshot(m);
  const [a, b] = hits[0];
  const c = m.v[a].clone().lerp(m.v[b], 0.5);
  const ex = startExtrude(m, a, b, c);
  dragExtrude(m, ex, hit.p);
  mk.selPts = new Set([ex.a2, ex.b2]);
  finish(m, before, 'Neues Viereck bis zur Maus. Weiter mit Strg+Rechtsklick.');
}
export function mergeSelected() {
  const m = cur();
  if (!needSel(m, 2)) return;
  const before = snapshot(m);
  const all = [...mk.selPts];
  let idx = drivers(m);
  if (idx.length === 1 && m.mirror && mk.selPts.has(m.mir[idx[0]]) && m.mir[idx[0]] !== idx[0]) {  // two partners: one middle point
    mergeVertex(m, m.mir[idx[0]], idx[0]);
    mk.selPts.clear();
    finish(m, before, 'Zusammengeführt (auf der Mitte).');
    return;
  }
  const target = idx.find((i) => m.mirror && isMid(m, i)) ?? idx[0];
  place(m, target, centroid(m, all.filter((i) => !(m.mirror && m.v[i].x < 0 && mk.selPts.has(m.mir[i]) && m.mir[i] !== i)) ));
  idx = idx.filter((i) => i !== target);
  for (const i of idx) mergeVertex(m, i, target, false);
  compact(m);
  mk.selPts.clear();
  finish(m, before, `${idx.length + 1} Punkte zusammengeführt.`);
}
export function connectSelected() {
  const m = cur();
  if (!m || mk.selPts.size < 2) { maskStatus('J verbindet zwei gewählte Punkte derselben Fläche.', true); return; }
  const idx = m.mirror ? drivers(m) : [...mk.selPts];
  if (idx.length !== 2) { maskStatus('J verbindet genau zwei Punkte derselben Fläche.', true); return; }
  const before = snapshot(m);
  if (!connectPoints(m, idx[0], idx[1])) { maskStatus('Die beiden Punkte liegen nicht auf derselben Fläche (oder sind schon verbunden).', true); return; }
  finish(m, before, 'Verbunden.');
}
export function deleteSelected(hover) {
  const m = cur();
  if (!m) return;
  if (mk.selMode !== 'v') { deleteParts(m); return; }
  const gone = new Set(mk.selPts.size ? mk.selPts : hover >= 0 ? [hover] : []);
  if (!gone.size) { maskStatus('Erst Punkte auswählen oder mit der Maus auf einen Punkt zeigen.', true); return; }
  if (m.mirror) for (const i of [...gone]) gone.add(m.mir[i]);
  const before = snapshot(m);
  m.faces = m.faces.map((f) => f.filter((x) => !gone.has(x)));
  cleanFaces(m);
  compact(m);
  mk.selPts.clear();
  mk.hover = null;
  finish(m, before, `${gone.size} Punkte gelöscht.`);
}

// ------------------------------------------------------------------------------------------ box and circle
let boxEl = null; let circleEl = null;
function overlay(cls) { const el = document.createElement('div'); el.className = `overlay ${cls}`; el.hidden = true; vp.append(el); return el; }
function hideOverlays() { if (boxEl) boxEl.hidden = true; if (circleEl) circleEl.hidden = true; }
export function startBox() { if (cur()) begin({ kind: 'box' }); }
export function startCircle() { if (cur()) { begin({ kind: 'circle' }); circleCursor(mk.mouse); } }
function boxRect(md, ev) {
  boxEl ||= overlay('selbox');
  const r = vp.getBoundingClientRect();
  const x0 = Math.min(md.x0, ev.clientX); const y0 = Math.min(md.y0, ev.clientY);
  Object.assign(boxEl.style, { left: `${x0 - r.left}px`, top: `${y0 - r.top}px`, width: `${Math.abs(ev.clientX - md.x0)}px`, height: `${Math.abs(ev.clientY - md.y0)}px` });
  boxEl.hidden = false;
  md.x1 = ev.clientX; md.y1 = ev.clientY;
}
function circleCursor(ev) {
  circleEl ||= overlay('selcircle');
  const r = vp.getBoundingClientRect();
  Object.assign(circleEl.style, { left: `${ev.clientX - r.left}px`, top: `${ev.clientY - r.top}px`, width: `${mk.circleR * 2}px`, height: `${mk.circleR * 2}px` });
  circleEl.hidden = false;
}
function paintCircle(ev, remove) { selectWhere((x, y) => Math.hypot(x - ev.clientX, y - ev.clientY) <= mk.circleR, remove); }
export function modalDown(e) {  // left button while an action runs
  const md = mk.modal;
  if (md.kind === 'box') { md.x0 = e.clientX; md.y0 = e.clientY; md.remove = e.shiftKey; return; }
  if (md.kind === 'circle') { paintCircle(e, e.shiftKey); return; }
  confirmModal();
}
export function modalUp(e) {
  const md = mk.modal;
  if (!md) return;
  if (md.kind === 'box' && md.x0 != null) {
    const x0 = Math.min(md.x0, e.clientX); const x1 = Math.max(md.x0, e.clientX);
    const y0 = Math.min(md.y0, e.clientY); const y1 = Math.max(md.y0, e.clientY);
    const n = selectWhere((x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1, md.remove);
    confirmModal();
    maskStatus(`${n} Punkte ${md.remove ? 'abgewählt' : 'ausgewählt'}.`);
  }
  if (md.kind === 'grab' && md.fromDrag) confirmModal();
}
vp.addEventListener('wheel', (e) => {  // circle select: the wheel sizes the circle (as in Blender)
  if (mk.modal?.kind !== 'circle') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  mk.circleR = Math.max(6, Math.min(200, mk.circleR * (e.deltaY > 0 ? 0.85 : 1.18)));
  circleCursor(e);
}, { capture: true, passive: false });

// ---------------------------------------------------------------------------------- view: frame the selection
export function frameSelection() {
  const m = cur();
  if (!m || !m.v.length) return;
  const idx = mk.selPts.size ? [...mk.selPts].filter((i) => m.v[i]) : m.v.map((_, i) => i);
  const c = centroid(m, idx);
  const r = Math.max(...idx.map((i) => m.v[i].distanceTo(c)), 0.01);
  const dist = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.4;
  const dir = camera.position.clone().sub(controls.target).normalize();
  controls.target.copy(c);
  camera.position.copy(c).addScaledVector(dir, dist);
  controls.update();
}

// X in Kante / Flaeche mode, like Blender: only the chosen edges (with their faces) or the chosen faces go;
// points stay where another face still uses them. Nothing chosen: the edge or face under the mouse.
function deleteParts(m) {
  const sel = new Set(mk.selPts);
  const h = mk.hover;
  if (!sel.size && h?.edge && mk.selMode === 'e') { sel.add(h.edge.a); sel.add(h.edge.b); }
  if (!sel.size && h?.face != null && mk.selMode === 'f' && m.faces[h.face]) for (const i of m.faces[h.face]) sel.add(i);
  if (!sel.size) { maskStatus(mk.selMode === 'e' ? 'Erst Kanten wählen oder mit der Maus auf eine Kante zeigen.' : 'Erst Flächen wählen oder mit der Maus auf eine Fläche zeigen.', true); return; }
  if (m.mirror) for (const i of [...sel]) sel.add(m.mir[i]);
  const hit = (f) => (mk.selMode === 'f' ? f.every((i) => sel.has(i))
    : f.some((a, k) => sel.has(a) && sel.has(f[(k + 1) % f.length])));
  const before = snapshot(m);
  const n = m.faces.length;
  m.faces = m.faces.filter((f) => !hit(f));
  if (m.faces.length === n) { maskStatus(mk.selMode === 'e' ? 'Die gewählten Punkte bilden keine Kante.' : 'Die gewählten Punkte bilden keine ganze Fläche.', true); return; }
  if (!m.faces.length) { restore(m, before); maskStatus('Das wäre die ganze Maske. Im Objektmodus löscht X die Maske.', true); return; }
  compact(m);
  mk.selPts.clear();
  mk.hover = null;
  finish(m, before, `${n - m.faces.length} ${n - m.faces.length === 1 ? 'Fläche' : 'Flächen'} gelöscht.`);
}
