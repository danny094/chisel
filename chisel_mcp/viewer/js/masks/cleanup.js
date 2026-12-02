// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { $ } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { deleteVertex, mergeVertex, pushHistory, restore, snapshot, splitFace } from './edit.js';
import { applyCut, ringCrossings } from './knife.js';
import './checkpanel.js';  // the "Prüfen" panel under "Ordnen"
import './quadrangulate.js';  // its button sits next to "Netz aufräumen"
import { edgesOf } from './pick.js';
import { STRAIGHT, cornerAngle, isSliver, peelQuad, trisToQuads } from './quads.js';
import { relaxStart } from './relax.js';
import { saveMask } from './save.js';
import { ekey, maskById } from './state.js';
import { MID_TOL, isMid, mirrorX, onMiddle, surfSnap } from './surface.js';
import { key, mk } from '../scene.js';

// ---- clean up ("Netz aufräumen"): what cuts leave behind, fixed in one undo step. In this order:
// 1. two straight points on one face that split it into two quads get connected
// 2. every other straight point (sits on an edge, its face became a 5-gon) has its cut continued through the ring
//    of quads to the border - or, with "lose Punkte löschen", is removed. Points shared with another mask always
//    continue (their common border must stay).
// 3. two neighbouring triangles that make a decent quad become one
// 4. points closer than a quarter of the mean edge are merged
// 5. a light smoothing of inner points (border and shared points fixed)
// Poles (inner points without 4 edges) are often wanted (nose wing): only shown, never "fixed".
export function sharedPoints(m) {
  const others = mk.list.filter((x) => x.id !== m.id).flatMap((x) => x.v);
  return new Set(m.v.map((_, i) => i).filter((i) => others.some((q) => q.distanceTo(m.v[i]) < 1e-6)));
}
export function continueCut(m, P, f) {  // P straight in face f (a 5-gon): run the cut on through the ring of quads
  const k = f.indexOf(P);
  const u = f[(k - 1 + f.length) % f.length]; const w = f[(k + 1) % f.length];
  const quad = f.filter((x) => x !== P);
  if (quad.length !== 4) return false;
  const qi = quad.indexOf(u);
  if (quad[(qi + 1) % 4] !== w) return false;
  const x = quad[(qi + 2) % 4]; const y = quad[(qi + 3) % 4];  // edge u-w lies opposite y-x (u next to y)
  const du = m.v[u].distanceTo(m.v[P]); const dw = m.v[P].distanceTo(m.v[w]);
  const t = du / (du + dw || 1);
  const seq = ringCrossings(m, y, x, t).seq;
  const start = seq.findIndex((c) => c.v == null && ekey(c.a, c.b) === ekey(y, x));
  const pc = { v: P };
  const full = start === 0 ? [pc, ...seq] : [...seq, pc];
  return applyCut(m, [full]) > 0;
}
export function cleanupMask(m, deleteLoose) {
  const out = { connected: 0, continued: 0, deleted: 0, tris: 0, merged: 0 };
  const stuck = new Set();  // straight points that could not be fixed (tried once)
  for (let guard = 0; guard < 300; guard++) {
    let changed = false;
    for (const f of m.faces) {
      if (f.length <= 4) continue;
      const straight = f.map((x, k) => [x, k]).filter(([x, k]) => cornerAngle(m, f, k) > STRAIGHT && !stuck.has(x)).map(([x]) => x);
      if (!straight.length) {
        if (f.length >= 6 && !stuck.has('f' + f.join()) && (peelQuad(m, f) || peelQuad(m, f, true))) { out.connected++; changed = true; break; }
        if (f.length >= 6) stuck.add('f' + f.join());
        continue;
      }
      let done = false;
      for (let i = 0; i < straight.length && !done; i++) for (let j = i + 1; j < straight.length && !done; j++) {
        const a = f.indexOf(straight[i]); const b = f.indexOf(straight[j]);
        const n1 = Math.abs(b - a) + 1; const n2 = f.length - Math.abs(b - a) + 1;
        if (n1 === 4 && n2 === 4 && splitFace(m, straight[i], straight[j])) {
          const pi = m.mir[straight[i]]; const pj = m.mir[straight[j]];
          if (m.mirror && ekey(pi, pj) !== ekey(straight[i], straight[j])) splitFace(m, pi, pj);
          out.connected++; done = true;
        }
      }
      if (done) { changed = true; break; }
      if (f.length >= 6 && (peelQuad(m, f) || peelQuad(m, f, true))) { out.connected++; changed = true; break; }
      const P = straight[0];
      {  // a loose point right next to a corner is a slip: merge it there instead of cutting a sliver
        const k = f.indexOf(P);
        const u = f[(k - 1 + f.length) % f.length]; const w = f[(k + 1) % f.length];
        const du = m.v[P].distanceTo(m.v[u]); const dw = m.v[P].distanceTo(m.v[w]);
        const t = du / (du + dw || 1);
        if ((t < 0.1 || t > 0.9) && !sharedPoints(m).has(P)) {
          mergeVertex(m, P, t < 0.1 ? u : w);
          out.merged++; changed = true; break;
        }
      }
      // delete only a pure edge point (straight in every face it is in): a real corner elsewhere would leave triangles
      const pure = m.faces.filter((g) => g.includes(P)).every((g) => cornerAngle(m, g, g.indexOf(P)) > STRAIGHT);
      if (deleteLoose && pure && !sharedPoints(m).has(P)) { deleteVertex(m, P); out.deleted++; changed = true; break; }
      if (f.length === 5 && continueCut(m, P, f)) { out.continued++; changed = true; break; }
      stuck.add(P);
      changed = true;
      break;
    }
    if (!changed) break;
  }
  out.tris = trisToQuads(m);
  for (let guard = 0; guard < 200; guard++) {  // tiny edges: measured LOCALLY (a dense nose tip is wanted density),
    // only an edge far shorter than the other edges of its own faces (a slip, a double click) is merged
    const emap = edgesOf(m);
    const shared = sharedPoints(m);
    let k = null;
    for (const [key, fs] of emap) {
      const [a, b] = key.split(',').map(Number);
      if (shared.has(a) && shared.has(b)) continue;
      const l = m.v[a].distanceTo(m.v[b]);
      let sum = 0; let cnt = 0;
      for (const fi of fs) {
        const f = m.faces[fi];
        for (let j = 0; j < f.length; j++) {
          const x = f[j]; const y = f[(j + 1) % f.length];
          if (ekey(x, y) === key) continue;
          sum += m.v[x].distanceTo(m.v[y]); cnt++;
        }
      }
      // merging an edge turns every quad on it into a triangle: only for real doubles, or between n-gons
      const quadsOn = fs.some((fi) => m.faces[fi].length === 4);
      if (cnt && (l < (sum / cnt) * 0.03 || (!quadsOn && l < (sum / cnt) * 0.12))) { k = [a, b]; break; }
    }
    if (!k) break;
    const [a, b] = k;
    if (shared.has(a)) mergeVertex(m, b, a); else mergeVertex(m, a, b);
    out.merged++;
  }
  const st = relaxStart(m);  // light smoothing of inner points
  const smoothed = new Set();
  for (let it = 0; it < 3; it++) {
    const moves = [];
    m.v.forEach((p, i) => {
      if (st.border.has(i) || st.shared.has(i) || st.adj[i].size < 3) return;
      const avg = new THREE.Vector3();
      for (const j of st.adj[i]) avg.add(m.v[j]);
      avg.multiplyScalar(1 / st.adj[i].size);
      const d = avg.sub(p); const n = surfSnap(p).n;
      if (n) d.addScaledVector(n, -d.dot(n));
      moves.push([i, p.clone().addScaledVector(d, 0.3)]);
    });
    for (const [i, q] of moves) { m.v[i].copy(m.mirror && isMid(m, i) ? onMiddle(q) : surfSnap(q).p); smoothed.add(i); }
  }
  if (m.mirror) {  // keep the smoothed points mirrored (only those: hand-placed points stay where they are)
    for (const i of smoothed) {
      const j = m.mir[i];
      if (j > i && smoothed.has(j) && Math.abs(m.v[i].x) > MID_TOL) m.v[j].copy(surfSnap(mirrorX(m.v[i])).p);
    }
  }
  out.left = m.faces.filter((f) => f.length !== 4).length;
  out.slivers = m.faces.filter((f) => isSliver(m, f)).length;
  return out;
}
export function runCleanup() {
  const m = maskById(mk.sel);
  if (!m) return;
  const before = snapshot(m);
  const bad0 = m.faces.filter((f) => f.length !== 4).length;
  let out;
  try { out = cleanupMask(m, $('cleanDelete').checked); } catch (err) {
    restore(m, before);
    maskStatus('Aufräumen fehlgeschlagen: ' + err.message, true);
    return;
  }
  pushHistory(m, before);
  mk.dirty.add(m.id);
  saveMask(m);
  renderFolders();
  updateMaskBar();
  const parts = [out.connected && `${out.connected}× verbunden`, out.continued && `${out.continued} Schnitte weitergeführt`,
    out.deleted && `${out.deleted} lose Punkte gelöscht`, out.tris && `${out.tris} Dreieckspaare zu Vierecken`,
    out.merged && `${out.merged} winzige Kanten verschmolzen`].filter(Boolean);
  maskStatus(`Aufgeräumt: ${parts.join(', ') || 'nichts zu tun'}. Nicht-Vierecke ${bad0} → ${out.left}`
    + (out.slivers ? `, ${out.slivers} sehr schmale Vierecke` : '')
    + (out.left || out.slivers ? ' (gelbe Punkte zeigen, wo)' : '') + '. Strg+Z nimmt alles zurück.');
}
$('cleanRun').addEventListener('click', runCleanup);
$('cleanPoles').addEventListener('change', (e) => { mk.showPoles = e.target.checked; if (mk.sel) mk.dirty.add(mk.sel); });
