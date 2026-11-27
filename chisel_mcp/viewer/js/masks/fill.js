// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { $ } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { maskNormals } from './draw.js';
import { pushHistory, snapshot } from './edit.js';
import { relaxStart } from './relax.js';
import { saveMask } from './save.js';
import { ekey } from './state.js';
import { mirrorX, surfSnap } from './surface.js';
import { grid, key, mk } from '../scene.js';

// ---- fill a hole (Alt + click on its border, like Maya's Shift+click / RetopoFlow Patches): a closed border loop
// inside the mask gets quads. Four clear corners with matching opposite sides -> a grid (Coons patch); otherwise a
// ring of quads around one middle point (one triangle left when the count is odd). New points lie on the form and
// are evened out. The outer border of the mask is no hole and is refused. Mirrored like everything else.
export function borderLoops(m) {
  const use = new Map();
  for (const f of m.faces) for (let k = 0; k < f.length; k++) {
    const a = f[k]; const b = f[(k + 1) % f.length];
    const key = ekey(a, b);
    if (use.has(key)) use.get(key).n++; else use.set(key, { n: 1, from: a, to: b });
  }
  const next = new Map();  // border edges keep the walking direction of their face
  for (const e of use.values()) if (e.n === 1) next.set(e.from, e.to);
  const loops = []; const seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop = []; let cur = start; let ok = true;
    while (!seen.has(cur)) {
      seen.add(cur); loop.push(cur);
      if (!next.has(cur)) { ok = false; break; }
      cur = next.get(cur);
    }
    if (ok && cur === start) loops.push(loop);
  }
  return loops;
}
export function loopLength(m, loop) { return loop.reduce((s2, x, k) => s2 + m.v[x].distanceTo(m.v[loop[(k + 1) % loop.length]]), 0); }
export function patchPoints(m, loopRev, norms) {  // new points + faces for a loop walked AGAINST its faces (fill side)
  const L = loopRev.length;
  const P = loopRev.map((i) => m.v[i]);
  const add = [];  // new positions
  const faces = [];  // with negative numbers for new points: -(k+1)
  if (L === 3 || L === 4) { faces.push(loopRev.slice()); return { add, faces }; }
  // four corners: the sharpest turns
  const turn = loopRev.map((_, k) => {
    const a = P[(k - 1 + L) % L].clone().sub(P[k]); const b = P[(k + 1) % L].clone().sub(P[k]);
    return [k, a.angleTo(b)];
  }).sort((x, y) => x[1] - y[1]).slice(0, 4).map(([k]) => k).sort((x, y) => x - y);
  const sides = turn.map((k, i) => (turn[(i + 1) % 4] - k + L) % L);
  if (L >= 6 && sides[0] === sides[2] && sides[1] === sides[3] && sides.every((x) => x >= 1)) {
    const [c0] = turn; const nu = sides[0]; const nv = sides[1];
    const at = (k) => loopRev[(c0 + k + L) % L];
    // boundary walks: bottom 0..nu, right nu..nu+nv, top (reversed), left (reversed)
    const B = (i) => at(i); const Rr = (j) => at(nu + j); const T = (i) => at(2 * nu + nv - i); const Lf = (j) => at((2 * nu + 2 * nv - j) % L);
    const grid = [];
    for (let j = 0; j <= nv; j++) {
      grid.push([]);
      for (let i = 0; i <= nu; i++) {
        if (j === 0) { grid[j].push(B(i)); continue; }
        if (j === nv) { grid[j].push(T(i)); continue; }
        if (i === 0) { grid[j].push(Lf(j)); continue; }
        if (i === nu) { grid[j].push(Rr(j)); continue; }
        const u = i / nu; const v = j / nv;
        const pv = (x) => m.v[x];
        const q = new THREE.Vector3()
          .addScaledVector(pv(Lf(j)), 1 - u).addScaledVector(pv(Rr(j)), u)
          .addScaledVector(pv(B(i)), 1 - v).addScaledVector(pv(T(i)), v)
          .addScaledVector(pv(B(0)), -(1 - u) * (1 - v)).addScaledVector(pv(B(nu)), -u * (1 - v))
          .addScaledVector(pv(T(0)), -(1 - u) * v).addScaledVector(pv(T(nu)), -u * v);
        add.push(q);
        grid[j].push(-add.length);
      }
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) faces.push([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]);
    return { add, faces };
  }
  // ring of quads around one middle point
  const c = P.reduce((a, x) => a.add(x), new THREE.Vector3()).multiplyScalar(1 / L);
  add.push(c);
  const mid = -1;
  for (let k = 0; k + 2 <= L - (L % 2 ? 1 : 0) - 0; k += 2) {
    if (k + 2 > L) break;
    faces.push([mid, loopRev[k], loopRev[(k + 1) % L], loopRev[(k + 2) % L]]);
  }
  if (L % 2) faces.push([mid, loopRev[L - 1], loopRev[0]]);
  return { add, faces };
}
export function fillHoleAt(m, a, b) {
  const loops = borderLoops(m);
  const loop = loops.find((lp) => lp.some((x, k) => ekey(x, lp[(k + 1) % lp.length]) === ekey(a, b)));
  if (!loop) { maskStatus('Dieser Rand ist nicht geschlossen, da gibt es kein Loch zu füllen.', true); return false; }
  const longest = loops.reduce((best, lp) => (loopLength(m, lp) > loopLength(m, best) ? lp : best), loops[0]);
  if (loops.length === 1 || loop === longest) { maskStatus('Das ist der Außenrand der Maske, kein Loch.', true); return false; }
  const before = snapshot(m);
  const norms = maskNormals(m);
  const fillOne = (lp) => {
    const rev = lp.slice().reverse();
    const { add, faces } = patchPoints(m, rev, norms);
    const ids = add.map((q) => { const k = m.v.length; m.v.push(surfSnap(q).p); m.mir.push(k); return k; });
    for (const f of faces) m.faces.push(f.map((x) => (x < 0 ? ids[-x - 1] : x)));
    return ids;
  };
  const ids1 = fillOne(loop);
  let mirrored = false;
  if (m.mirror) {  // the partner hole on the other side, filled the same way
    const twin = loop.map((x) => m.mir[x]);
    const set = new Set(loop);
    const twinLoop = loops.find((lp) => lp.length === twin.length && twin.every((x) => lp.includes(x)));
    if (twinLoop && !twin.some((x) => set.has(x))) {
      const ids2 = fillOne(twinLoop);
      if (ids2.length === ids1.length) ids1.forEach((k, i) => {
        m.mir[k] = ids2[i]; m.mir[ids2[i]] = k; m.v[ids2[i]].copy(surfSnap(mirrorX(m.v[k])).p);
      });
      mirrored = true;
    }
  }
  // even the new points out along the surface
  const st = relaxStart(m);
  const fresh = new Set(m.v.map((_, i) => i).filter((i) => i >= before.v.length));
  for (let it = 0; it < 6; it++) for (const i of fresh) {
    const nb = st.adj[i]; if (!nb || nb.size < 2) continue;
    const avg = new THREE.Vector3(); for (const j of nb) avg.add(m.v[j]); avg.multiplyScalar(1 / nb.size);
    m.v[i].copy(surfSnap(m.v[i].clone().lerp(avg, 0.6)).p);
  }
  pushHistory(m, before);
  mk.dirty.add(m.id);
  saveMask(m);
  renderFolders();
  updateMaskBar();
  const nq = m.faces.length - before.faces.length;
  maskStatus(`Loch gefüllt: ${nq} Flächen${mirrored ? ' (gespiegelt auf beiden Seiten)' : ''}.`);
  return true;
}
