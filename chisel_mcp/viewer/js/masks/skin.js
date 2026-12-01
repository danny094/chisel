// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';

// ---- the drawn net as a smooth skin: only the person's points lie on the form, everything between them is a
// gently curved patch through those points (Phong tessellation with the net's own normals). Projecting every sample
// onto the original made lines and fill follow each dent of a generated model (TRELLIS bumps) and cost thousands of
// surface queries per redraw, so editing got slower with every face. Now: one query per point, cached while the
// point and its normal stay the same (dragging one point re-projects only it and its neighbours).

const cache = new WeakMap();  // mask -> Map(key -> projected point)
const k6 = (v) => `${v.x.toFixed(6)},${v.y.toFixed(6)},${v.z.toFixed(6)}`;

/** The net's points on the form, re-projected only where position or normal changed. */
export function anchors(m, vn, project) {
  let old = cache.get(m);
  const next = new Map();
  const out = m.v.map((p, i) => {
    const key = `${k6(p)}|${vn[i].x.toFixed(4)},${vn[i].y.toFixed(4)},${vn[i].z.toFixed(4)}`;
    let q = old?.get(key) || next.get(key);
    if (!q) q = project(p, vn[i]);
    next.set(key, q);
    return q;
  });
  cache.set(m, next);
  old = null;
  return out;
}

const ALPHA = 0.75;  // how round the skin is between the points (0 = flat faces, 1 = full Phong curve)
const _p = new THREE.Vector3(); const _t = new THREE.Vector3(); const _s = new THREE.Vector3(); const _u = new THREE.Vector3();

/** A point of triangle (A, B, C) with normals (nA, nB, nC) at barycentric (a, b, c), lifted along the normal. */
export function skinPoint(A, B, C, nA, nB, nC, a, b, c, lift, out = new THREE.Vector3()) {
  _p.set(0, 0, 0).addScaledVector(A, a).addScaledVector(B, b).addScaledVector(C, c);
  _s.set(0, 0, 0);
  for (const [P, n, w] of [[A, nA, a], [B, nB, b], [C, nC, c]]) {
    if (!w) continue;
    const d = _u.copy(_p).sub(P).dot(n);
    _t.copy(_p).addScaledVector(n, -d);  // _p projected onto the point's tangent plane
    _s.addScaledVector(_t, w);
  }
  out.copy(_p).multiplyScalar(1 - ALPHA).addScaledVector(_s, ALPHA);
  _t.set(0, 0, 0).addScaledVector(nA, a).addScaledVector(nB, b).addScaledVector(nC, c);
  if (_t.lengthSq() > 1e-12) out.addScaledVector(_t.normalize(), lift);
  return out;
}
