// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';

// ---- the drawn net between its points: faces and edges sampled from the triangles of each face (skinPoint),
// lifted a little along the points' normals so the net stays over the model. ALPHA below sets how round it is.

// how round the skin is between the points (0 = flat faces, 1 = full Phong curve). Flat, like Blender shows the mask
// object: a curve through the points' normals bent straight edges into arcs where the normals differ (the round
// edge of a roof) and dipped the net under the model; what the viewer shows should be what Blender gets.
const ALPHA = 0;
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
