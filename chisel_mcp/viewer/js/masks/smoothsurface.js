// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the smoothed model for the binding "Glatt": the same Taubin smoothing as Blender's surface_smooth.py (the
// model welded by position, a step to the neighbours' mean and a slightly larger one back, open borders stay), so a
// point placed here lies where "Netz erzeugen" puts it. One BVH per number of rounds, built on first use.
import * as THREE from 'three';
import { bvh } from '../paint.js';
import { ensureSurface } from './surface.js';
import { mk } from '../scene.js';

const LAMBDA = 0.5, MU = -0.53, WELD = 1e-5;
const cache = new Map();  // rounds -> { geo, surface }
let welded = null;  // { P (Float64Array), T (Uint32Array), edges (Uint32Array), fixed, median, surface }

function weld() {
  const s = ensureSurface();
  if (!s) return null;
  if (welded?.surface === s) return welded;
  const pos = s.geo.attributes.position.array; const idx = s.geo.index.array;
  const n0 = pos.length / 3; const map = new Int32Array(n0); const keys = new Map(); const pts = [];
  for (let i = 0; i < n0; i++) {
    const k = `${Math.round(pos[3 * i] / WELD)},${Math.round(pos[3 * i + 1] / WELD)},${Math.round(pos[3 * i + 2] / WELD)}`;
    let j = keys.get(k);
    if (j === undefined) { j = pts.length / 3; keys.set(k, j); pts.push(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]); }
    map[i] = j;
  }
  const P = Float64Array.from(pts); const tris = []; const ecount = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const a = map[idx[t]], b = map[idx[t + 1]], c = map[idx[t + 2]];
    if (a === b || b === c || a === c) continue;
    tris.push(a, b, c);
    for (const [x, y] of [[a, b], [b, c], [c, a]]) { const k = x < y ? x * 4294967296 + y : y * 4294967296 + x; ecount.set(k, (ecount.get(k) || 0) + 1); }
  }
  const edges = new Uint32Array(ecount.size * 2); const fixed = new Uint8Array(P.length / 3); const len = [];
  let e = 0;
  for (const [k, c] of ecount) {
    const x = Math.floor(k / 4294967296), y = k % 4294967296;
    edges[e++] = x; edges[e++] = y;
    if (c === 1) { fixed[x] = 1; fixed[y] = 1; }
    len.push(Math.hypot(P[3 * x] - P[3 * y], P[3 * x + 1] - P[3 * y + 1], P[3 * x + 2] - P[3 * y + 2]));
  }
  len.sort((a, b) => a - b);
  welded = { P, T: Uint32Array.from(tris), edges, fixed, median: len[len.length >> 1] || 0.001, surface: s };
  return welded;
}

/** how many rounds smooth away bumps of about `mm` (stored with the mask, Blender uses the same number) */
export function roundsFor(mm) {
  const w = weld();
  if (!w) return 1;
  return Math.max(1, Math.min(200, Math.ceil(4 * (mm / 1000 / w.median) ** 2)));
}

/** the smoothed points (Float64Array, welded order) and triangles: also used by the test against Blender */
export function smoothed(rounds) {
  const w = weld();
  if (!w) return null;
  const n = w.P.length / 3; const deg = new Float64Array(n);
  for (const i of w.edges) deg[i]++;
  let P = Float64Array.from(w.P); const S = new Float64Array(P.length);
  for (let r = 0; r < rounds; r++) for (const f of [LAMBDA, MU]) {
    S.fill(0);
    for (let e = 0; e < w.edges.length; e += 2) {
      const a = 3 * w.edges[e], b = 3 * w.edges[e + 1];
      S[a] += P[b]; S[a + 1] += P[b + 1]; S[a + 2] += P[b + 2];
      S[b] += P[a]; S[b + 1] += P[a + 1]; S[b + 2] += P[a + 2];
    }
    for (let i = 0; i < n; i++) {
      if (!deg[i] || w.fixed[i]) continue;
      for (let c = 0; c < 3; c++) P[3 * i + c] += f * (S[3 * i + c] / deg[i] - P[3 * i + c]);
    }
  }
  return { P, T: w.T };
}

function surfaceFor(rounds) {
  const w = weld();
  if (!w || !bvh) return null;
  const hit = cache.get(rounds);
  if (hit?.surface === w.surface) return hit;
  const { P, T } = smoothed(rounds);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(P), 3));
  geo.setIndex(new THREE.BufferAttribute(T.slice(), 1));  // own copy: the BVH reorders its index in place
  geo.computeBoundsTree = bvh.computeBoundsTree; geo.disposeBoundsTree = bvh.disposeBoundsTree;
  geo.computeBoundsTree();
  for (const [k, old] of cache) if (old.surface !== w.surface) { old.geo.disposeBoundsTree(); old.geo.dispose(); cache.delete(k); }
  const out = { geo, surface: w.surface };
  cache.set(rounds, out);
  return out;
}

/** closest point of the smoothed model (rounds from form_rules.smooth_iter) */
export function smoothSnap(p, rounds) {
  const s = surfaceFor(rounds);
  const t = s?.geo.boundsTree.closestPointToPoint(p, {});
  return t ? t.point.clone() : p.clone();
}

export const smoothReady = () => !!mk.surface;
