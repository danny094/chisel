// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- selection and the Blender style edits on it: G move (G G slides along the edges), S scale, E extrude the
// selection (faces, border edges, points: extruderegion.js), Ctrl+right click extrude to the cursor, M merge, J connect, X delete, B box, C circle, L linked,
// Alt+click edge loop. Every move keeps the points on the surface; with "Spiegeln" the partner points follow.
// While such an action runs (mk.modal) a left click confirms it, Esc or a right click cancels it.
import { rulePosition } from './formrules.js';
import { planeOf, toPlane } from './rigid.js';
import * as THREE from 'three';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { autoMerge, mergeEnabled, mergePlan } from './automerge.js';
import { cleanFaces, compact, connectPoints, dragExtrude, mergeVertex, moveVertex, pushHistory, restore, snapshot, startExtrude } from './edit.js';
import { refreshSelection } from './selview.js';
import { clearElements, selectionFor, setElements, toggleElement } from './selection.js';
import { topology } from './selectpath.js';
import { edgesOf, screenOf } from './pick.js';
import { saveMask } from './save.js';
import { ekey, maskById } from './state.js';
import { axisMove, depthAxis, depthMove } from './axis.js';
import { bevelCancel, bevelConfirm, bevelKey, bevelMove } from './bevelmodal.js';
import { insetCancel, insetConfirm, insetKey, insetMove } from './insetmodal.js';
import { loopCancel, loopConfirm, loopKey, loopMove } from './loopcut.js';
import { snapMark } from './snap.js';
import { extrudeInput, extrudeRegion } from './extruderegion.js';
import { acceptBase, canFollow, moveTransform, translating } from './transformsnap.js';
import { clearTransformPreview } from './transformpreview.js';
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
export function updateSelection(m) { refreshSelection(m); updateMaskBar(); }
export function clearSel() { clearElements(); mk.selPts.clear(); if (cur()) updateSelection(cur()); }
export function selectPoint(i, add) {
  const m = cur();
  if (!m) return;
  toggleElement(m, i, add);
  updateSelection(m);
}
export function selectEdge(ed, add) {  // Kante mode: both ends of the edge
  const m = cur();
  if (!m || !ed) return;
  toggleElement(m, ekey(ed.a, ed.b), add);
  updateSelection(m);
}
export function selectFace(fi, add) {  // Flaeche mode: all corners of the face
  const m = cur();
  const f = m?.faces[fi];
  if (!f) return;
  toggleElement(m, fi, add);
  updateSelection(m);
}
export function selectAll(how) {  // 'all' | 'none' | 'invert'
  const m = cur();
  if (!m) return;
  const current = selectionFor(m)?.selected || (mk.selMode === 'v' ? mk.selPts : new Set());
  const ids = how === 'none' ? [] : topology(m.v.length, m.faces, mk.selMode).ids;
  setElements(m, how === 'invert' ? ids.filter(id => !current.has(id)) : ids);
  updateSelection(m);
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
  selectionFor(m);
  clearElements(); // Box and circle retain their vertex-based selection.
  const { vpos, vis } = shown(m);
  let n = 0;
  vpos.forEach((p, i) => {
    if (vis && !vis[i]) return;
    const [x, y, z] = screenOf(p);
    if (z > 1 || !test(x, y)) return;
    if (remove) mk.selPts.delete(i); else mk.selPts.add(i);
    n++;
  });
  updateSelection(m);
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
  selectionFor(m);
  clearElements();
  const nb = neighbours(m);
  if (!add) mk.selPts.clear();
  const todo = [i];
  const seen = new Set([i]);
  while (todo.length) { const x = todo.pop(); mk.selPts.add(x); for (const y of nb[x]) if (!seen.has(y)) { seen.add(y); todo.push(y); } }
  updateSelection(m);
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
  return { points: out, closed };
}
export function selectLoop(ed, add) {
  const m = cur();
  if (!m || !ed) return;
  const old = selectionFor(m);
  const { points, closed } = loopFrom(m, ed.a, ed.b);
  const mode = mk.selMode;
  const ids = new Set(add ? old?.selected : []);
  const loose = new Set(add ? old?.loose || mk.selPts : []);
  if (mode === 'e') {
    points.slice(1).forEach((i, k) => ids.add(ekey(points[k], i)));
    if (closed) ids.add(ekey(points.at(-1), points[0]));
  } else if (mode === 'v') points.forEach(i => ids.add(i));
  else points.forEach(i => loose.add(i));
  setElements(m, ids, null, loose);
  updateSelection(m);
}

// -------------------------------------------------------------------------------------- modal move and scale
export function planeHit(ev, c) {  // the mouse ray against the plane through c facing the camera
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
function place(m, i, p) {  // a rigid point stays on its plane (rigid.js), the others go onto the form
  const q = planeOf(m, i);
  moveVertex(m, i, rulePosition(m,i,p) || (q ? toPlane(q,p) : m.mirror && isMid(m,i) ? onMiddle(p) : surfSnap(p).p));
}
function needSel(m, n = 1) {
  if (m) selectionFor(m);
  if (m && mk.selPts.size >= n) return true;
  maskStatus(n > 1 ? `Dafür ${n} Punkte auswählen (Klick, Umschalt+Klick, A, B, C, L, Alt+Klick).` : 'Erst Punkte auswählen (Klick, Umschalt+Klick, A, B, C, L, Alt+Klick).', true);
  return false;
}
function begin(modal) {
  if (mk.pathPreview && cur()) {
    mk.pathPreview = null;
    refreshSelection(cur());
  }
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
  if (md.initial) for (const [i,p] of md.initial) m.v[i].copy(p);
  clearTransformPreview();
  document.getElementById('transformFeedback').hidden = true;
  md.kind = 'slide';
  md.nb = md.idx.map((i) => [...nb[i]].filter((j) => !mk.selPts.has(j)).map((j) => ({ j, p: m.v[j].clone() })));
  updateMaskBar();
}
export function modalMove(ev) {
  const md = mk.modal;
  if (!md || md.confirming) return;
  if (md.kind === 'loopcut') { loopMove(ev); return; }
  if (md.kind === 'bevel') { bevelMove(ev); return; }
  if (md.kind === 'inset') { insetMove(ev); return; }
  if (md.kind === 'circle') { circleCursor(ev); if (ev.buttons & 1) paintCircle(ev, ev.shiftKey); return; }
  if (md.kind === 'box') { if (md.x0 != null) boxRect(md, ev); return; }
  const m = md.m;
  if (translating(md)) {
    md.depthDrag = md.kind === 'grab' && !md.fromDrag && md.axis && depthAxis(md.c,md.axis);
    let d;
    if (!md.axis || md.depthDrag) {
      d = planeHit(ev,md.c).sub(md.reference ? md.planeStart : md.start);
      if (md.depthDrag) d = depthMove(d,md.axis);
    } else {
      d = axisMove(ev,{clientX:md.sx,clientY:md.sy},md.c,md.axis);
    }
    moveTransform(md,ev,d);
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
  }
  mk.dirty.add(m.id);
}
export async function confirmModal() {
  const md = mk.modal;
  if (!md || md.confirming) return;
  if (md.pickingDirection || (translating(md) && md.pickingPlane)) {
    const candidate = md.pickingDirection ? md.directionCandidate : md.planeCandidate;
    if (candidate) {
      if (md.pickingDirection) md.perpendicular = candidate;
      else md.reference = candidate;
      md.pickingDirection = false;
      md.pickingPlane = false;
      md.planeStart = planeHit(mk.mouse,md.c);
      md.planeX = mk.mouse.clientX;
      md.planeY = mk.mouse.clientY;
      updateMaskBar();
      modalMove(mk.mouse);
    }
    return;
  }
  if (translating(md) && md.pickingBase) {
    if (acceptBase(md)) modalMove(mk.mouse);
    return;
  }
  if (translating(md) && md.blocked) return;
  if (md.kind === 'extrude' && md.idx.every((i,k) => md.m.v[i].distanceToSquared(md.orig[k]) < 1e-18)) {
    maskStatus('Die neue Kante zuerst verschieben oder mit Esc abbrechen.',true);
    return;
  }
  let pairs = [];
  if (translating(md) && mergeEnabled()) {
    md.confirming = true;
    try {
      await mk.saving;
      if (mk.modal !== md) return;
      pairs = await mergePlan(md);
    } catch (err) {
      if (mk.modal === md) maskStatus(err.message, true);
      return;
    } finally { md.confirming = false; }
    if (mk.modal !== md) return;  // Esc while Blender was computing
  }
  clearTransformPreview();
  document.getElementById('transformFeedback').hidden = true;
  mk.modal = null;
  controls.enabled = true;
  if (md.kind === 'box' || md.kind === 'circle') { hideOverlays(); updateMaskBar(); return; }
  if (md.kind === 'loopcut') { loopConfirm(md); return; }
  if (md.kind === 'bevel') { bevelConfirm(md); return; }
  if (md.kind === 'inset') { insetConfirm(md); return; }
  const m = md.m;
  if (md.kind === 'extrude') selectExtruded(md);
  if (translating(md)) m.preciseFormEdit = true;
  snapMark(null);
  let text = { grab: 'Verschoben.', scale: 'Skaliert.', slide: 'Entlang der Kanten verschoben.', extrude: 'Herausgezogen.' }[md.kind];
  const merged = pairs.length ? autoMerge(m, pairs) : 0;  // "Automatisch verbinden" (automerge.js)
  if (merged) text += ` ${merged} ${merged === 1 ? 'Punkt' : 'Punkte'} verbunden.`;
  finish(m, md.before, text);
}
export function cancelModal() {
  const md = mk.modal;
  if (!md) return false;
  clearTransformPreview();
  document.getElementById('transformFeedback').hidden = true;
  mk.modal = null;
  controls.enabled = true;
  hideOverlays();
  if (md.kind === 'loopcut') loopCancel(md);
  if (md.kind === 'bevel') bevelCancel(md);
  if (md.kind === 'inset') { insetCancel(md); redraw(md.m); updateMaskBar(); maskStatus('Abgebrochen.'); return true; }
  snapMark(null);
  if (md.before) {
    restore(md.m, md.before); redraw(md.m);
    if (md.kind === 'extrude') {
      if (md.elements) setElements(md.m, md.elements.selected, md.elements.anchor, md.elements.loose);
      else mk.selPts = new Set(md.sel);
    }
  }
  updateMaskBar();
  maskStatus('Abgebrochen.');
  return true;
}
export function modalKey(e) {  // keys while an action runs; true = handled
  const md = mk.modal;
  if (!md) return false;
  if (e.key === 'Escape') { cancelModal(); return true; }
  if (md.confirming) return true;
  if (e.key === 'Enter') { if (translating(md)) modalMove(mk.mouse); confirmModal(); return true; }
  if (md.kind === 'loopcut' && loopKey(e)) return true;
  if (md.kind === 'bevel' && bevelKey(e)) return true;
  if (md.kind === 'inset' && insetKey(e)) return true;
  if (md.kind === 'grab' && e.key.toLowerCase() === 'g' && !e.ctrlKey && !e.altKey) { toSlide(md); return true; }
  const k = e.key.toLowerCase();
  if (k === 'f' && !e.repeat && !e.ctrlKey && !e.altKey && canFollow(md)) {
    md.follow = !md.follow;
    md.pickingBase = false;
    md.pickingPlane = false;
    md.reference = null;
    updateMaskBar();
    modalMove(mk.mouse);
    return true;
  }
  if (md.kind === 'extrude' && md.reference && k === 'r' && !e.repeat && !e.ctrlKey && !e.altKey) {
    md.pickingDirection = !md.perpendicular && !md.pickingDirection;
    md.perpendicular = null;
    md.directionCandidate = null;
    md.pickingBase = false;
    modalMove(mk.mouse);
    return true;
  }
  if (translating(md) && !md.fromDrag && k === 'p' && !e.ctrlKey && !e.altKey) {
    md.follow = false;
    md.pickingPlane = !md.reference && !md.pickingPlane;
    md.reference = null;
    md.planeCandidate = null;
    md.perpendicular = null;
    md.pickingDirection = false;
    md.pickingBase = false;
    md.axis = null;
    updateMaskBar();
    modalMove(mk.mouse);
    return true;
  }
  if (translating(md) && k === 'b' && !e.ctrlKey && !e.altKey) {
    md.pickingPlane = false;
    md.follow = false;
    md.pickingDirection = false;
    md.pickingBase = true;
    updateMaskBar();
    modalMove(mk.mouse);
    return true;
  }
  if ((md.kind === 'grab' || md.kind === 'extrude') && (k === 'x' || k === 'y' || k === 'z') && !e.ctrlKey && !e.altKey) {  // lock an axis, again = free
    md.reference = null;
    md.pickingPlane = false;
    md.pickingDirection = false;
    md.perpendicular = null;
    updateMaskBar();
    md.axis = md.axis === k ? null : k;
    modalMove(mk.mouse);
    const what = md.kind === 'grab' ? 'Verschieben' : 'Herausziehen';
    if (md.follow) maskStatus(md.axis ? `Der Oberfläche folgen · Zugrichtung ${k.toUpperCase()}` : 'Zugrichtung X/Y/Z wählen');
    else maskStatus(md.axis ? `${what} entlang ${k.toUpperCase()}` : `${what} frei`);
    return true;
  }
  return true;  // everything else waits until the action is done
}

// -------------------------------------------------------------------------------- extrude, merge, connect, delete
function selectedBorderEdge(m) {
  const edges = edgesOf(m);
  const hits = [];
  const explicit = selectionFor(m);
  for (const [k, fs] of edges) {
    if (fs.length !== 1) continue;
    const [a, b] = k.split(',').map(Number);
    if (mk.selMode === 'e' && explicit?.selected.size ? explicit.selected.has(k) : mk.selPts.has(a) && mk.selPts.has(b)) hits.push([a, b]);
  }
  if (m.mirror && hits.length === 2) {  // the edge and its mirror image count as one
    const [p, q] = hits;
    if (ekey(m.mir[p[0]], m.mir[p[1]]) === ekey(q[0], q[1])) return [m.v[p[0]].x + m.v[p[1]].x >= 0 ? p : q];
  }
  return hits;
}
export function startExtrudeSel() {  // E: everything selected at once, like Blender's Extrude Region
  const m = cur();
  if (!needSel(m, 2)) return;
  const input = extrudeInput(m);
  if (!input.faces.length && !input.edges.length) {
    maskStatus(mk.selMode === 'f' ? 'E: erst Flächen wählen.' : 'E zieht Randkanten oder ganze Flächen heraus: die Auswahl enthält keine.', true);
    return;
  }
  const before = snapshot(m);
  const sel = [...mk.selPts];
  const ex = selectionFor(m);
  const elements = ex ? { selected: new Set(ex.selected), anchor: ex.anchor, loose: new Set(ex.loose) } : null;
  const r = extrudeRegion(m, input);
  // the points that drive the move: one of each mirror pair (its partner follows), middle points themselves
  const idx = r.moved.filter((i) => !(m.mirror && m.mir[i] !== i && r.moved.includes(m.mir[i]) && m.v[i].x < 0));
  const c = centroid(m, idx);
  begin({ kind: 'extrude', m, before, source: r.source, made: r, c, sel, elements, idx, orig: idx.map((i) => m.v[i].clone()),
    start: planeHit(mk.mouse, c), sx: mk.mouse.clientX, sy: mk.mouse.clientY, axis: null });
  const what = [input.faces.length && `${r.faces.length} ${r.faces.length === 1 ? 'Fläche' : 'Flächen'}`,
    r.edges.length && `${r.edges.length} ${r.edges.length === 1 ? 'Randkante' : 'Randkanten'}`].filter(Boolean).join(' und ');
  maskStatus(`Herausziehen: ${what} · X/Y/Z: Achse · Klick/Enter: übernehmen · Esc: zurück`);
}
function selectExtruded(md) {  // afterwards the copy is selected, in the current mode (as in Blender)
  const { m, made } = md;
  if (!made) { mk.selPts = new Set([md.ex.a2, md.ex.b2]); return; }
  const faceEdges = made.faces.flatMap((fi) => m.faces[fi].map((a, k, f) => ekey(a, f[(k + 1) % f.length])));
  if (mk.selMode === 'f' && made.faces.length) setElements(m, made.faces);
  else if (mk.selMode === 'e') setElements(m, new Set([...made.edges, ...faceEdges]));
  else { clearElements(); mk.selPts = new Set(made.moved); }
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
  if (translating(md)) modalMove(e);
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
  if (md.kind === 'grab' && md.fromDrag) {
    if (Math.hypot(e.clientX-md.sx,e.clientY-md.sy) < .5) { cancelModal(); return; }
    modalMove(e);
    if (md.blocked) cancelModal(); else confirmModal();
  }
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
