// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- fills ONE n-gon for "Vierecke bilden". A quad whose one side carries k extra points (what a loop cut limited to
// marked faces leaves on its neighbours) gets the classic transition: a row of inner points and only quads when k is
// even; when k is odd one triangle in the middle of the strip (all quads is impossible for an odd number of sides).
// Any other n-gon: the best-shaped quad is cut off, else the best ear (a triangle that later pairs up with a
// neighbour). Mirror partners of new inner points are paired by the caller.
import * as THREE from 'three';
import { splitFace } from './edit.js';
import { copyGroup } from './facegroups.js';
import { STRAIGHT, cornerAngle, peelQuad } from './quads.js';
import { ekey } from './state.js';
import { surfSnap } from './surface.js';

// the face as [A, P1..Pk, B, C, D] when it has 4 real corners and all straight points lie on one side, else null
function sideRun(m, f) {
  const n = f.length;
  const idx = f.map((_, k) => k).filter((k) => cornerAngle(m, f, k) <= STRAIGHT);
  if (idx.length !== 4) return null;
  let start = -1;
  for (let j = 0; j < 4; j++) {
    const gap = (idx[(j + 1) % 4] - idx[j] + n) % n - 1;
    if (gap > 0) { if (start >= 0) return null; start = idx[j]; }
  }
  return start < 0 ? null : [...f.slice(start), ...f.slice(0, start)];
}

// r = [A, P1..Pk, B, C, D]: a strip from the top row down to a row of inner points (D, I.., C), then nested quads
// below it. An odd k leaves one top segment in the middle without an inner partner: that becomes the one triangle.
function runFill(m, r, added) {
  const k = r.length - 4;
  const T = r.slice(0, k + 2);  // A, P1..Pk, B
  const [C, D] = [r[k + 2], r[k + 3]];
  const c = k - (k % 2);  // number of inner points
  let tri = -1;
  if (k % 2) {  // of the two middle segments the one nearer the mirror middle, so both halves choose alike
    const mx = (t) => Math.abs(m.v[T[t]].x + m.v[T[t + 1]].x);
    tri = mx((k - 1) / 2) <= mx((k + 1) / 2) ? (k - 1) / 2 : (k + 1) / 2;
  }
  const I = Array.from({ length: c }, () => { const id = m.v.length; m.v.push(new THREE.Vector3()); m.mir.push(id); added.push(id); return id; });
  const row = [D, ...I, C];
  const anchors = I.map(() => []);  // the top points each inner point hangs under
  const out = [];
  let s = 0;
  for (let t = 0; t <= k; t++) {
    if (t === tri) { out.push([T[t], T[t + 1], row[s]]); if (s > 0 && s <= c) anchors[s - 1].push(t + 1); continue; }
    out.push([T[t], T[t + 1], row[s + 1], row[s]]);
    s++;
    if (s <= c) anchors[s - 1].push(t + 1);
  }
  // inner points: drawn together towards the middle (else the quads at A-D and B-C become slivers), the outer ones
  // deep and the middle ones shallow, so the nested quads open up like a U
  const [pA, pB, pC, pD] = [T[0], T[k + 1], C, D].map((i) => m.v[i]);
  I.forEach((id, j) => {
    const u = anchors[j].reduce((sum, a) => sum + a / (k + 1), 0) / anchors[j].length;
    const s = 0.5 + (u - 0.5) * 0.7;
    const lvl = Math.min(j, c - 1 - j);
    const w = c > 2 ? 0.6 - 0.35 * lvl / (c / 2 - 1) : 0.5;
    m.v[id].copy(surfSnap(pA.clone().lerp(pB, s).lerp(pD.clone().lerp(pC, s), w)).p);
  });
  if (c) out.push([C, D, I[0], I[c - 1]]);
  for (let j = 1; j < c / 2; j++) out.push([I[c - j], I[j - 1], I[j], I[c - j - 1]]);
  return out;
}

const minAngle = (m, t) => Math.min(...t.map((_, k) => cornerAngle(m, t, k)));
function clipEar(m, f) {
  const n = f.length;
  const nrm = new THREE.Vector3();
  f.forEach((x, k) => nrm.add(m.v[x].clone().cross(m.v[f[(k + 1) % n]])));
  let best = null;
  for (let i = 0; i < n; i++) {
    const a = f[(i - 1 + n) % n]; const p = f[i]; const b = f[(i + 1) % n];
    if (cornerAngle(m, f, i) > STRAIGHT) continue;
    const c = m.v[a].clone().sub(m.v[p]).cross(m.v[b].clone().sub(m.v[p]));
    if (c.dot(nrm) > 0) continue;  // a dent, not an ear
    const score = minAngle(m, [a, p, b]);
    if (!best || score > best.score) best = { score, a, b };
  }
  if (!best || !splitFace(m, best.a, best.b)) return false;
  const pa = m.mir[best.a]; const pb = m.mir[best.b];
  if (m.mirror && ekey(pa, pb) !== ekey(best.a, best.b)) splitFace(m, pa, pb);
  return true;
}

export function fillFace(m, fi, added) {  // true = the face changed
  const f = m.faces[fi];
  const r = sideRun(m, f);
  if (r) { m.faces.splice(fi, 1, ...runFill(m, r, added).map((g) => copyGroup(f, g))); return true; }
  return peelQuad(m, f) || peelQuad(m, f, true) || clipEar(m, f);
}
