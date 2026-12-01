// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- "on the surface": a guide line runs through its points and rests on the HIGHEST spots of the form between
// them, bridging the dips instead of following every wobble of a washed-out model. For each piece it is measured how
// far the straight piece sinks into the form (outward, square to the piece), and the line takes the upper convex
// hull of that profile (a taut string laid over the form). Where the piece runs outside the form it stays straight. On a convex shape (a round barrel) the hull is the surface
// itself, so the line still lies on it; dents and noise are spanned.
import * as THREE from 'three';
import { raycaster } from '../notes.js';
import { surfSnap } from '../masks/surface.js';
import { camera, mk } from '../scene.js';

const _o = new THREE.Vector3();
const _d = new THREE.Vector3();

// outward direction of a piece: the mean surface normal at its ends, else towards the camera, made square to the
// piece (a point on an edge has a slanted normal; the line must still only rise sideways, never slide along itself)
function outward(a, b) {
  const n = new THREE.Vector3();
  const na = surfSnap(a).n; const nb = surfSnap(b).n;
  if (na) n.add(na);
  if (nb) n.add(nb);
  if (n.lengthSq() < 0.05) n.copy(camera.position).sub(a.clone().lerp(b, 0.5));
  const along = b.clone().sub(a);
  if (along.lengthSq() > 1e-12) { along.normalize(); n.addScaledVector(along, -n.dot(along)); }
  if (n.lengthSq() < 1e-8) n.copy(camera.position).sub(a.clone().lerp(b, 0.5));
  return n.normalize();
}

// how deep q lies INSIDE the form, measured along n: the ray from q outwards leaves the mesh through a face turned
// the same way (a back face). Outside the form the height is 0 and the line stays straight; an overhang above q (a
// lip, an edge, the other side of the model) is a front face seen from outside and counts for nothing (dev.8 cast
// from far outside inwards and took such overhangs as "high spots", the line then bulged away from the mesh).
function heightAt(q, n, reach) {
  const s = mk.surface;
  raycaster.set(_o.copy(q), _d.copy(n));
  raycaster.near = s.lift * 0.3;  // a point lying on a face must not count its own face as the way out
  raycaster.far = reach;
  raycaster.firstHitOnly = true;
  const hit = raycaster.intersectObject(s.mesh, false)[0];
  raycaster.firstHitOnly = false;
  raycaster.near = 0;
  raycaster.far = Infinity;
  return hit && hit.face && hit.face.normal.dot(n) > 0 ? hit.distance : 0;
}

// upper convex hull of (t, h), t rising; returns the hull height for every t
function upperHull(ts, hs) {
  const pts = ts.map((t, i) => [t, hs[i]]).filter((p) => p[1] != null);
  const hull = [];
  for (const p of pts) {
    while (hull.length >= 2) {
      const [a, b] = hull.slice(-2);
      if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0) hull.pop(); else break;
    }
    hull.push(p);
  }
  return ts.map((t) => {
    let k = 0;
    while (k < hull.length - 2 && hull[k + 1][0] < t) k++;
    const [a, b] = [hull[k], hull[k + 1] || hull[k]];
    return b[0] === a[0] ? a[1] : a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]);
  });
}

// lay one piece (dense points from a to b, straight or curved) onto the high spots of the form
// The ends stay exactly on the person's points (0.40.0-dev.6 lifted the whole piece onto the highest bump, then the
// line floated beside its own points): only in between the line rises where the form sticks out above it.
export function restOnTop(piece) {
  const s = mk.surface;
  if (!s || piece.length < 2) return piece;
  const a = piece[0]; const b = piece[piece.length - 1];
  const n = outward(a, b);
  const len = piece.reduce((sum, p, i) => sum + (i ? p.distanceTo(piece[i - 1]) : 0), 0);
  const reach = Math.min(Math.max(len * 0.35, s.r * 0.02), s.r * 0.35);
  const ts = []; let acc = 0;
  piece.forEach((p, i) => { acc += i ? p.distanceTo(piece[i - 1]) : 0; ts.push(len ? acc / len : i); });
  const hs = piece.map((p) => heightAt(p, n, reach));
  hs[0] = 0;
  hs[hs.length - 1] = 0;
  const top = upperHull(ts, hs);
  const last = piece.length - 1;
  return piece.map((p, i) => p.clone().addScaledVector(n, Math.max(0, top[i]) + (i && i < last ? s.lift : 0)));
}
