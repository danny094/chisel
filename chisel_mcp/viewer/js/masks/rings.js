// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- rings around limbs (like RetopoFlow "Contours"): in ring mode a stroke ACROSS an arm, leg or finger cuts the
// surface with the plane through the stroke and the view direction; the closed cross-section the stroke crosses
// gets N evenly spaced points. The next ring is joined to the last one with a strip of quads, so a few strokes make
// a tube. A new mask (via "+") starts with its first two rings; in a selected mask a ring joins the last ring, or a
// border loop of the mask with the same number of points. Mirrored to the other side when "Spiegeln" is on and the
// ring lies on one side.
import * as THREE from 'three';
import { $, api } from '../core.js';
import { renderFolders } from '../folders.js';
import { camera, fold, mk, toBlender, vp } from '../scene.js';
import { maskStatus, nextMaskColor, selectMask, suggestMaskName, updateMaskBar } from './bar.js';
import { faceNewell } from './draw.js';
import { pushHistory, snapshot } from './edit.js';
import { screenOf } from './pick.js';
import { saveMask } from './save.js';
import { drawCreation } from './snap.js';
import { borderLoops } from './fill.js';
import { fromServer, maskById } from './state.js';
import { ensureSurface, mirrorX, surfSnap } from './surface.js';

export const ring = { on: false, count: 8, pending: null, last: null };  // last = {mask, ids}

// the stroke on screen while it is drawn
let line = null;
export function strokePreview(x0, y0, x1, y1) {
  if (!line) {
    line = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    line.setAttribute('class', 'overlay ringstroke');
    line.innerHTML = '<line stroke="#f2c94c" stroke-width="2" stroke-dasharray="6 4"/>';
    vp.append(line);
  }
  const r = vp.getBoundingClientRect();
  const l = line.firstChild;
  l.setAttribute('x1', x0 - r.left); l.setAttribute('y1', y0 - r.top);
  l.setAttribute('x2', x1 - r.left); l.setAttribute('y2', y1 - r.top);
  line.style.display = x0 == null ? 'none' : '';
}

function rayDir(x, y) {
  const r = vp.querySelector('canvas').getBoundingClientRect();
  const ndc = new THREE.Vector3(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1, 0.5);
  return ndc.unproject(camera).sub(camera.position).normalize();
}

// all closed cross-sections of the surface with a plane (through point c, normal n)
function sections(n, c) {
  const g = mk.surface.geo;
  const pos = g.attributes.position.array; const idx = g.index.array;
  const nv = pos.length / 3;
  const d = new Float32Array(nv);
  for (let i = 0; i < nv; i++) d[i] = (pos[i * 3] - c.x) * n.x + (pos[i * 3 + 1] - c.y) * n.y + (pos[i * 3 + 2] - c.z) * n.z;
  const key = (i, j) => {  // an edge of the surface by the positions of its ends (glTF splits points at UV seams)
    const a = `${pos[i * 3].toFixed(6)},${pos[i * 3 + 1].toFixed(6)},${pos[i * 3 + 2].toFixed(6)}`;
    const b = `${pos[j * 3].toFixed(6)},${pos[j * 3 + 1].toFixed(6)},${pos[j * 3 + 2].toFixed(6)}`;
    return a < b ? a + '|' + b : b + '|' + a;
  };
  const point = new Map(); const nb = new Map();
  const at = (i, j) => {
    const k = key(i, j);
    if (!point.has(k)) {
      const t = d[i] / (d[i] - d[j]);
      point.set(k, new THREE.Vector3(pos[i * 3] + (pos[j * 3] - pos[i * 3]) * t, pos[i * 3 + 1] + (pos[j * 3 + 1] - pos[i * 3 + 1]) * t,
        pos[i * 3 + 2] + (pos[j * 3 + 2] - pos[i * 3 + 2]) * t));
      nb.set(k, []);
    }
    return k;
  };
  for (let f = 0; f < idx.length; f += 3) {
    const a = idx[f]; const b = idx[f + 1]; const cc = idx[f + 2];
    const s = [a, b, cc].map((i) => d[i] > 0);
    if (s[0] === s[1] && s[1] === s[2]) continue;
    const cut = [];
    for (const [i, j] of [[a, b], [b, cc], [cc, a]]) if ((d[i] > 0) !== (d[j] > 0)) cut.push(at(i, j));
    if (cut.length === 2 && cut[0] !== cut[1]) { nb.get(cut[0]).push(cut[1]); nb.get(cut[1]).push(cut[0]); }
  }
  const loops = []; const seen = new Set();
  for (const start of nb.keys()) {
    if (seen.has(start)) continue;
    const loop = [start]; seen.add(start);
    let prev = null; let cur = start; let closed = false;
    for (;;) {
      const next = nb.get(cur).find((k) => k !== prev && (!seen.has(k) || (k === start && loop.length > 2)));
      if (next == null) break;
      if (next === start) { closed = true; break; }
      seen.add(next); loop.push(next); prev = cur; cur = next;
    }
    if (closed && loop.length >= 6) loops.push(loop.map((k) => point.get(k)));
  }
  return loops;
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax; const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}

function resample(loop, n, startNear) {
  const L = loop.length; const seg = [];
  let total = 0;
  for (let k = 0; k < L; k++) { const l = loop[k].distanceTo(loop[(k + 1) % L]); seg.push(l); total += l; }
  // start at the loop point nearest to the stroke start (on screen)
  let s0 = 0; let bd = Infinity;
  loop.forEach((p, k) => { const [x, y] = screenOf(p); const dd = Math.hypot(x - startNear[0], y - startNear[1]); if (dd < bd) { bd = dd; s0 = k; } });
  const out = []; let k = s0; let acc = 0; let walked = 0;
  for (let i = 0; i < n; i++) {
    const want = (total * i) / n;
    while (walked + seg[k] < want) { walked += seg[k]; k = (k + 1) % L; }
    acc = (want - walked) / (seg[k] || 1);
    out.push(loop[k].clone().lerp(loop[(k + 1) % L], acc));
  }
  return out;
}

// the ring for a stroke: the plane through the eye and the stroke, the section the stroke crosses
function ringFromStroke(x0, y0, x1, y1) {
  const n = rayDir(x0, y0).cross(rayDir(x1, y1)).normalize();
  if (n.lengthSq() < 1e-12) return null;
  const loops = sections(n, camera.position);
  let best = null; let bd = Infinity;
  for (const lp of loops) {
    let dmin = Infinity;
    for (let k = 0; k < lp.length; k += Math.max(1, Math.floor(lp.length / 200))) {
      const [x, y, z] = screenOf(lp[k]);
      if (z > 1) continue;
      dmin = Math.min(dmin, segDist(x, y, x0, y0, x1, y1));
    }
    if (dmin < bd) { bd = dmin; best = lp; }
  }
  if (!best || bd > 25) return null;
  return resample(best, ring.count, [x0, y0]).map((p) => surfSnap(p).p);
}

// faces joining ring A (indices) to ring B (indices), turned so they look outward
function bridge(m, A, B) {
  const n = A.length;
  let bestOff = 0; let bestRev = false; let bd = Infinity;
  for (const rev of [false, true]) {
    const b = rev ? B.slice().reverse() : B;
    for (let o = 0; o < n; o++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += m.v[A[k]].distanceTo(m.v[b[(k + o) % n]]);
      if (s < bd) { bd = s; bestOff = o; bestRev = rev; }
    }
  }
  const b = (bestRev ? B.slice().reverse() : B);
  const Bb = A.map((_, k) => b[(k + bestOff) % n]);
  let faces = A.map((_, k) => [A[k], A[(k + 1) % n], Bb[(k + 1) % n], Bb[k]]);
  const ctr = A.reduce((s, i) => s.add(m.v[i]), new THREE.Vector3()).multiplyScalar(1 / n);
  const f0 = faces[0];
  const fc = f0.reduce((s, i) => s.add(m.v[i]), new THREE.Vector3()).multiplyScalar(0.25);
  if (faceNewell(m, f0).dot(fc.sub(ctr)) < 0) faces = faces.map((f) => f.slice().reverse());
  return faces;
}

const oneSide = (pts) => pts.every((p) => p.x > 1e-4) || pts.every((p) => p.x < -1e-4);

function addDraftRing(c, pts) {
  if (c.saving || c.rings.length === 2) return;
  c.rings.push(pts);
  drawCreation();
  updateMaskBar();
  if (c.rings.length === 1) maskStatus('Erster Ring gesetzt. Jetzt einen zweiten Strich quer über die Gliedmaße ziehen.');
  else maskStatus('Zwei Ringe gesetzt. Mit Fertig oder Enter bestätigen.');
}

export async function finishRingCreate(c) {
  const m = { v: c.rings.flat(), faces: [], mir: [] };
  const n = c.rings[0].length;
  const mirror = c.mirror;
  m.mir = m.v.map((_, i) => i);
  m.faces = bridge(m, [...Array(n).keys()], [...Array(n).keys()].map((k) => k + n));
  let note = '';
  if (mirror && oneSide(m.v)) {  // the same tube on the other side
    const base = m.v.length;
    m.v.slice().forEach((p, i) => { m.v.push(surfSnap(mirrorX(p)).p); m.mir.push(i); m.mir[i] = base + i; });
    m.faces.push(...m.faces.map((f) => f.map((i) => i + base).reverse()));
  } else if (mirror) note = ' (liegt über der Mitte: ohne Spiegelbild)';
  const body = { folder: c.folder, name: suggestMaskName(c.folder), color: nextMaskColor(), mirror,
    verts: m.v.map(toBlender), faces: m.faces, mir: m.mir };
  const res = await api('/api/masks', { method: 'POST', body: JSON.stringify(body) });
  mk.creating = null;
  drawCreation();
  if (!maskById(res.id)) mk.list.push(fromServer(res));
  fold.collapsed.delete(c.folder);
  selectMask(res.id);
  ring.pending = null;
  ring.last = { mask: res.id, ids: [...Array(n).keys()].map((k) => k + n) };
  maskStatus(`„${res.name}“ als Röhre aus ${n} Vierecken angelegt${note}. Weitere Striche setzen die Röhre fort.`);
}

function ringInMask(m, pts) {
  const n = ring.count;
  let A = ring.last && ring.last.mask === m.id && ring.last.ids.every((i) => m.v[i]) ? ring.last.ids : null;
  if (!A) {  // a border loop of the mask with the same count, nearest to the new ring
    const ctr = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / n);
    let bd = Infinity;
    for (const lp of borderLoops(m)) {
      if (lp.length !== n) continue;
      const c = lp.reduce((s, i) => s.add(m.v[i]), new THREE.Vector3()).multiplyScalar(1 / n);
      if (c.distanceTo(ctr) < bd) { bd = c.distanceTo(ctr); A = lp; }
    }
  }
  if (!A && !ring.pending) {
    ring.pending = pts;
    maskStatus('Erster Ring gesetzt. Noch einen Strich, dann entsteht die Röhre.');
    return;
  }
  const before = snapshot(m);
  const add = (p) => { m.v.push(p); m.mir.push(m.v.length - 1); return m.v.length - 1; };
  if (!A) { A = ring.pending.map(add); ring.pending = null; }
  const B = pts.map(add);
  m.faces.push(...bridge(m, A, B));
  let mirrored = false;
  if (m.mirror && oneSide([...A.map((i) => m.v[i]), ...pts]) && A.every((i) => m.mir[i] !== i || true)) {
    // partners of ring A (existing or new) and a mirrored ring B
    const A2 = A.map((i) => {
      if (m.mir[i] !== i) return m.mir[i];
      const k = add(surfSnap(mirrorX(m.v[i])).p); m.mir[i] = k; m.mir[k] = i; return k;
    });
    const B2 = B.map((i) => { const k = add(surfSnap(mirrorX(m.v[i])).p); m.mir[i] = k; m.mir[k] = i; return k; });
    m.faces.push(...bridge(m, A2, B2));
    mirrored = true;
  }
  ring.last = { mask: m.id, ids: B };
  pushHistory(m, before);
  mk.dirty.add(m.id);
  saveMask(m);
  renderFolders();
  updateMaskBar();
  maskStatus(`Ring angesetzt: ${n} Vierecke${mirrored ? ' (gespiegelt)' : ''}. Weitere Striche setzen die Röhre fort, Esc beendet.`);
}

export function finishStroke(x0, y0, x1, y1) {
  strokePreview(null);
  if (Math.hypot(x1 - x0, y1 - y0) < 15) { maskStatus('Den Strich quer über die Gliedmaße ziehen (von Rand zu Rand).', true); return; }
  if (!ensureSurface()) return;
  const pts = ringFromStroke(x0, y0, x1, y1);
  if (!pts) { maskStatus('Kein geschlossener Querschnitt unter dem Strich gefunden. Quer über Arm, Bein oder Finger ziehen.', true); return; }
  if (mk.creating) { if (mk.creating.rings) addDraftRing(mk.creating, pts); return; }
  const m = maskById(mk.sel);
  if (m) ringInMask(m, pts);
}

export function setRingMode(on) {
  ring.on = on;
  ring.pending = null;
  if (!on) ring.last = null;
  updateMaskBar();
}
$('ringCount').addEventListener('input', (e) => {
  const n = Math.round(Number(e.target.value));
  if (n >= 4 && n <= 64) { ring.count = n % 2 ? n + 1 : n; ring.pending = null; ring.last = null; }
});
