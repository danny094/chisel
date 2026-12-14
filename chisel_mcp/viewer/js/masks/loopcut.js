// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Ctrl+R: loop cut like Blender. While it runs (mk.modal kind 'loopcut') the ring of quads across the edge under
// the mouse shows as yellow lines, cut evenly (1 cut in the middle, 2 at thirds, ...); the wheel (or + / -, or a digit)
// sets how many. A click or Enter cuts, Esc or a right click cancels. When faces are marked the ring stays inside
// them, else it runs as far as the quads go. The middle mouse still turns the view.
import * as THREE from 'three';
import { renderFolders } from '../folders.js';
import { freeMesh } from './workmode.js';
import { selectionFor, setElements } from './selection.js';
import { maskStatus, setSelMode, updateMaskBar } from './bar.js';
import { dotMaterial } from './dots.js';
import { pushHistory, restore, snapshot } from './edit.js';
import { applyCut, ringCrossings } from './knife.js';
import { withPull } from './offset.js';
import { edgesOf, pickEdge } from './pick.js';
import { saveMask } from './save.js';
import { skinAlong } from './skinline.js';
import { ekey, maskById } from './state.js';
import { maskGroup, mk, vp } from '../scene.js';

const MAX = 24;
mk.loopCuts = 1;  // remembered for the next Ctrl+R, like Blender

function markedFaces(m) {  // faces whose points are all chosen; none = no limit
  if (!mk.selPts?.size) return null;
  if (freeMesh(m)) {
    const ex = selectionFor(m);
    return ex?.mode === 'f' && ex.selected.size ? new Set(ex.selected) : null;
  }
  const s = new Set();
  m.faces.forEach((f, fi) => { if (f.every((i) => mk.selPts.has(i))) s.add(fi); });
  return s.size ? s : null;
}
const spots = (n) => Array.from({ length: n }, (_, i) => (i + 1) / (n + 1));  // evenly along every edge of the ring

function clearView(md) {
  if (!md?.view) return;
  maskGroup.remove(md.view);
  md.view.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  md.view = null;
}
function drawRing(md) {
  clearView(md);
  const { m, ring } = md;
  if (!ring) return;
  const g = new THREE.Group();
  const at = (c, t) => m.v[c.a].clone().lerp(m.v[c.b], t);
  for (const t of spots(md.n)) {
    // the same relative place on every edge (the walk keeps a and b on one side of the ring), drawn on the net's
    // own skin: through each face of the ring, not on the model underneath
    const pts = [];
    ring.pairFaces.forEach((fi, i) => {
      const seg = skinAlong(m, fi, at(ring.seq[i], t), at(ring.seq[(i + 1) % ring.seq.length], t));
      pts.push(...(pts.length ? seg.slice(1) : seg));
    });
    if (!pts.length) pts.push(...skinAlong(m, ring.edgeFace, at(ring.seq[0], t), at(ring.seq[0], t), 0));
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    g.add(pts.length > 1 ? new THREE.Line(geo, withPull(new THREE.LineBasicMaterial({ color: 0xf2c94c, depthTest: false })))
      : new THREE.Points(geo, withPull(dotMaterial(0xf2c94c, 7))));
  }
  g.traverse((o) => { o.renderOrder = 10; o.raycast = () => {}; });
  maskGroup.add(g);
  md.view = g;
}
function say(md) {
  const n = md.n;
  if (!md.ring) {
    maskStatus(md.allowed ? 'Loop Cut: mit der Maus auf eine Kante der markierten Flächen zeigen.' : 'Loop Cut: mit der Maus auf eine Kante zeigen.');
    return;
  }
  maskStatus(`Loop Cut: ${n} ${n === 1 ? 'Schnitt' : 'Schnitte'} durch ${md.ring.faces} ${md.ring.faces === 1 ? 'Fläche' : 'Flächen'}`
    + `${md.allowed ? ' (nur markierte)' : ''}. Mausrad: mehr / weniger, Klick: schneiden.`);
}

export function startLoopCut(fromShelf = false) {
  const m = maskById(mk.sel);
  if (!m) return;
  mk.modal = { kind: 'loopcut', started: performance.now(), m, n: mk.loopCuts, allowed: markedFaces(m), ring: null, view: null, key: '' };
  if (fromShelf) say(mk.modal);
  else loopMove(mk.mouse);
  updateMaskBar();
}

export function loopMove(ev) {
  const md = mk.modal;
  const ed = pickEdge(ev, md.m);
  const key = ed ? ekey(ed.a, ed.b) : '';
  if (key === md.key && md.view) return;  // the same ring: nothing to redraw
  md.key = key;
  md.ring = null;
  if (ed) {
    const r = ringCrossings(md.m, ed.a, ed.b, 0.5, md.allowed);
    const edges = edgesOf(md.m);
    const pairFaces = [];  // per step of the ring the face it crosses: shared by two neighbouring crossings
    for (let i = 0; i < r.seq.length - 1 + (r.closed ? 1 : 0); i++) {
      const p = r.seq[i]; const q = r.seq[(i + 1) % r.seq.length];
      const fq = new Set(edges.get(ekey(q.a, q.b)) || []);
      const f = (edges.get(ekey(p.a, p.b)) || []).find((x) => fq.has(x));
      if (f != null) pairFaces.push(f);
    }
    const edgeFace = (edges.get(ekey(ed.a, ed.b)) || [])[0];
    if (pairFaces.length) md.ring = { ...r, faces: new Set(pairFaces).size, pairFaces, edgeFace };
  }
  drawRing(md);
  say(md);
}

export function setLoopCount(n) {
  const md = mk.modal;
  md.n = Math.max(1, Math.min(MAX, n));
  mk.loopCuts = md.n;
  drawRing(md);
  say(md);
}

export function loopConfirm(md) {
  clearView(md);
  const { m, ring } = md;
  if (!ring) { maskStatus('Kein Schnitt: die Maus war auf keiner Kante.'); updateMaskBar(); return; }
  const before = snapshot(m);
  const n0 = m.v.length;
  const seqs = spots(md.n).map((t) => ring.seq.map(({ a, b }) => ({ a, b, t })));
  const cut = freeMesh(m) ? new Set() : null;
  const made = applyCut(m, seqs, ring.closed, cut);
  if (!made) { restore(m, before); maskStatus('Hier läuft kein Viereck-Ring weiter.', true); updateMaskBar(); return; }
  if (cut) {
    setSelMode('e');
    setElements(m, cut);
    mk.visDirty = true;
  } else if (md.allowed) for (let i = n0; i < m.v.length; i++) mk.selPts.add(i);  // the marked area stays marked, new points included
  pushHistory(m, before);
  saveMask(m);
  mk.dirty.add(m.id);
  renderFolders();
  maskStatus(`Loop Cut: ${md.n} ${md.n === 1 ? 'Schnitt' : 'Schnitte'}, ${made} Flächen geteilt.`);
  updateMaskBar();
}
export function loopCancel(md) { clearView(md); }

export function loopKey(e) {  // keys while the loop cut runs; true = handled
  const md = mk.modal;
  if (e.key === '+' || e.key === 'PageUp' || e.code === 'NumpadAdd') { setLoopCount(md.n + 1); return true; }
  if (e.key === '-' || e.key === 'PageDown' || e.code === 'NumpadSubtract') { setLoopCount(md.n - 1); return true; }
  if (/^[1-9]$/.test(e.key)) { setLoopCount(Number(e.key)); return true; }
  return false;
}

vp.addEventListener('wheel', (e) => {  // the wheel sets the number of cuts instead of zooming (as in Blender)
  if (mk.modal?.kind !== 'loopcut') return;
  e.preventDefault();
  e.stopImmediatePropagation();
  setLoopCount(mk.modal.n + (e.deltaY < 0 ? 1 : -1));
}, { capture: true, passive: false });
