// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- points ON the drawn net: the same smooth skin and lift as the mask's fill and edges (draw.js), so a preview
// across a face (the loop cut's and the knife's yellow lines) lies in the drawn surface instead of on the model
// underneath. Draw them with withPull (offset.js) so "Vor der Form" moves them along with the net.
import * as THREE from 'three';
import { draped, faceTriangles } from './draw.js';
import { skinPoint } from './skin.js';
import { mk } from '../scene.js';

const _v0 = new THREE.Vector3(); const _v1 = new THREE.Vector3(); const _v2 = new THREE.Vector3();
function bary(X, A, B, C) {  // barycentric coordinates of X (projected into the triangle's plane)
  _v0.subVectors(B, A); _v1.subVectors(C, A); _v2.subVectors(X, A);
  const d00 = _v0.dot(_v0); const d01 = _v0.dot(_v1); const d11 = _v1.dot(_v1);
  const d20 = _v2.dot(_v0); const d21 = _v2.dot(_v1);
  const den = d00 * d11 - d01 * d01 || 1e-30;
  const b = (d11 * d20 - d01 * d21) / den; const c = (d00 * d21 - d01 * d20) / den;
  return [1 - b - c, b, c];
}

/** steps+1 points of the straight line p -> q through face fi (p, q on the face, raw mask positions), on the skin. */
const sk = (m) => mk.views.get(m.id)?.userData.skin;
function onSkin(m, [A, B, C], w) {
  const k = sk(m);
  return skinPoint(k.P[A], k.P[B], k.P[C], k.vn[A], k.vn[B], k.vn[C], w[0], w[1], w[2], k.lift);
}

/** steps+1 points of the straight line p -> q through face fi (p, q on the face, raw mask positions), on the skin. */
export function skinAlong(m, fi, p, q, steps = 8) {
  const tris = faceTriangles(m, m.faces[fi]);
  const out = [];
  for (let s = 0; s <= steps; s++) {
    const X = p.clone().lerp(q, steps ? s / steps : 0);
    if (!sk(m)) { out.push(draped(X)); continue; }
    let best = null;
    for (const t of tris) {
      const w = bary(X, m.v[t[0]], m.v[t[1]], m.v[t[2]]);
      const low = Math.min(...w);
      if (!best || low > best.low) best = { t, w, low };
    }
    const w = best.w.map((x) => Math.max(0, x));
    const sum = w[0] + w[1] + w[2] || 1;
    out.push(onSkin(m, best.t, w.map((x) => x / sum)));
  }
  return out;
}

/** The point at t on edge a -> b of the drawn net. */
export function skinEdge(m, a, b, t) {
  return sk(m) ? onSkin(m, [a, b, b], [1 - t, t, 0]) : draped(m.v[a].clone().lerp(m.v[b], t));
}

const _tri = new THREE.Triangle(); const _cp = new THREE.Vector3(); const _w = new THREE.Vector3();
/** A free line of raw points (the knife's) on the skin: each piece cut into steps, every sample onto the nearest
 * triangle of the net. Samples away from the net (the line runs past its border) lie on the model instead. */
export function skinPath(m, pts, steps = 12) {
  if (!sk(m)) return pts.map((p) => draped(p));
  const tris = m.faces.flatMap((f) => faceTriangles(m, f)).map((t) => {  // with a bounding sphere for a quick skip
    const c = m.v[t[0]].clone().add(m.v[t[1]]).add(m.v[t[2]]).multiplyScalar(1 / 3);
    return { t, c, r: Math.max(...t.map((i) => m.v[i].distanceTo(c))) };
  });
  const at = (X) => {
    let best = null;
    const tryTri = ({ t }) => {
      _tri.set(m.v[t[0]], m.v[t[1]], m.v[t[2]]);
      _tri.closestPointToPoint(X, _cp);
      const d = _cp.distanceToSquared(X);
      if (!best || d < best.d) best = { d, t, cp: _cp.clone() };
    };
    let near = null;  // start with the nearest centre, then only triangles whose sphere can still beat it
    for (const x of tris) { const d = x.c.distanceTo(X); if (!near || d < near.d) near = { d, x }; }
    if (near) tryTri(near.x);
    for (const x of tris) {
      const gap = x.c.distanceTo(X) - x.r;
      if (gap > 0 && gap * gap > best.d) continue;
      tryTri(x);
    }
    if (!best) return draped(X);
    const [A, B, C] = best.t.map((i) => m.v[i]);
    const size = Math.max(A.distanceTo(B), B.distanceTo(C), C.distanceTo(A));
    if (Math.sqrt(best.d) > 0.5 * size) return draped(X);
    _tri.set(A, B, C).getBarycoord(best.cp, _w);
    return onSkin(m, best.t, [_w.x, _w.y, _w.z]);
  };
  const out = [];
  pts.forEach((p, i) => {
    if (!i) { out.push(at(p)); return; }
    for (let s = 1; s <= steps; s++) out.push(at(pts[i - 1].clone().lerp(p, s / steps)));
  });
  return out;
}
