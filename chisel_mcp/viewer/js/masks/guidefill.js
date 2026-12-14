// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- a closed guide line filled with a clean quad net (like Blender's Grid Fill). With four sharp corners the
// four sides become a grid between them (a Coons patch: opposite sides get the same number of pieces). A round or
// free shape gets the classic circle fill: one ring of quads along the line and a square grid inside it, so no
// face is pinched. The points along the line are laid onto the model (a guide line rests on the high spots like a
// ruler and runs straight through a curved forehead, so taken as it is the net floated or sank by millimetres);
// they stay fixed while the inner points are relaxed (averaged with their neighbours) and laid onto the model.
import * as THREE from 'three';
import { pathOf } from '../guides/draw.js';
import { faceNewell } from './draw.js';
import { modelSnap, onMiddle, surfSnap } from './surface.js';
import { mk } from '../scene.js';

const lenOf = (pts, closed) => {
  let s = 0;
  for (let k = 0; k + 1 < pts.length; k++) s += pts[k].distanceTo(pts[k + 1]);
  if (closed) s += pts[pts.length - 1].distanceTo(pts[0]);
  return s;
};

// n points evenly along an open polyline (both ends included when last = true)
function resample(pts, n, last) {
  const seg = []; let total = 0;
  for (let k = 0; k + 1 < pts.length; k++) { const l = pts[k].distanceTo(pts[k + 1]); seg.push(l); total += l; }
  const out = []; let k = 0; let walked = 0;
  const count = last ? n + 1 : n;
  for (let i = 0; i < count; i++) {
    const want = (total * i) / n;
    while (k < seg.length - 1 && walked + seg[k] < want) { walked += seg[k]; k++; }
    out.push(pts[k].clone().lerp(pts[k + 1], seg[k] ? Math.min(1, (want - walked) / seg[k]) : 0));
  }
  return out;
}

// n points along an open polyline (its end left out) such that the points at the indices `cuts` are among them:
// every point of the guide line is a grid point, so a point added by double click (or moved) carries its grid line
function resampleThrough(pts, n, cuts) {
  const bounds = [0, ...[...new Set(cuts)].filter((c) => c > 0 && c < pts.length - 1).sort((x, y) => x - y), pts.length - 1];
  const parts = [];
  for (let k = 0; k + 1 < bounds.length; k++) parts.push(pts.slice(bounds[k], bounds[k + 1] + 1));
  if (parts.length > n || parts.length < 2) return resample(pts, n, false);
  const L = parts.map((q) => lenOf(q, false)); const total = L.reduce((x, y) => x + y, 0) || 1;
  const cnt = L.map((l) => Math.max(1, Math.round((n * l) / total)));
  let sum = cnt.reduce((x, y) => x + y, 0);
  const pick = (ok, score) => { let best = -1; cnt.forEach((c, i) => { if (ok(i) && (best < 0 || score(i) > score(best))) best = i; }); return best; };
  while (sum > n) { const k = pick((i) => cnt[i] > 1, (i) => -L[i] / cnt[i]); if (k < 0) break; cnt[k]--; sum--; }  // the densest part gives one up
  while (sum < n) { const k = pick(() => true, (i) => L[i] / cnt[i]); cnt[k]++; sum++; }  // the sparsest part gets one more
  return parts.flatMap((q, k) => resample(q, cnt[k], false));
}

// the line's sharp corners (non-smooth points where it turns by more than 35°), as indices into the dense path.
// More than four (a notch, a bend on the middle line): the four that lie furthest apart along the line become the
// grid's corners, so any polygon gets an even grid; the circle fill is only for round lines (fewer than four).
// Before, five or more corners fell back to the circle fill, whose few large inner faces sank under the forehead.
function corners(g, path) {
  const n = g.pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const q = g.pts[i];
    if (q.smooth) continue;
    const a = g.pts[(i - 1 + n) % n].p; const b = g.pts[(i + 1) % n].p;
    const t1 = q.p.clone().sub(a).normalize(); const t2 = b.clone().sub(q.p).normalize();
    const turn = t1.angleTo(t2);
    if (turn < THREE.MathUtils.degToRad(35)) continue;
    let k = path.pieces?.[i];
    if (k == null) {
      let bd = Infinity;
      path.forEach((p, j) => { const d = p.distanceToSquared(q.p); if (d < bd) { bd = d; k = j; } });
    }
    out.push({ k, turn });
  }
  out.sort((x, y) => x.k - y.k);
  if (out.length <= 4) return out.map((c) => c.k);
  // arc length along the closed line at each candidate
  const acc = [0];
  for (let j = 1; j < path.length; j++) acc.push(acc[j - 1] + path[j].distanceTo(path[j - 1]));
  const per = acc[path.length - 1] + path[path.length - 1].distanceTo(path[0]);
  const s = out.map((c) => acc[c.k]);
  let best = null; let bs = -Infinity;
  const m = out.length;
  for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) for (let c = b + 1; c < m; c++) for (let d = c + 1; d < m; d++) {
    const gaps = [s[b] - s[a], s[c] - s[b], s[d] - s[c], per - s[d] + s[a]];
    // the shortest side counts most (no sliver of a side), the sharper corners break ties
    const score = Math.min(...gaps) / per + 0.05 * (out[a].turn + out[b].turn + out[c].turn + out[d].turn);
    if (score > bs) { bs = score; best = [a, b, c, d]; }
  }
  return best.map((i) => out[i].k);
}

// a Coons patch over boundary B (2a + 2b points, counter-wise): grid[i][j] = point index, new inner points added to v
function coons(v, B, a, b) {
  const N = 2 * a + 2 * b;
  const P = (k) => v[B[((k % N) + N) % N]];
  const C0 = (i) => P(i); const D1 = (j) => P(a + j); const C1 = (i) => P(2 * a + b - i); const D0 = (j) => P(N - j);
  const P00 = P(0); const P10 = P(a); const P11 = P(a + b); const P01 = P(2 * a + b);
  const grid = [];
  for (let i = 0; i <= a; i++) {
    grid.push([]);
    for (let j = 0; j <= b; j++) {
      let id;
      if (j === 0) id = B[i];
      else if (i === a) id = B[a + j];
      else if (j === b) id = B[2 * a + b - i];
      else if (i === 0) id = B[(N - j) % N];
      else {
        const u = i / a; const w = j / b;
        const p = new THREE.Vector3()
          .addScaledVector(C0(i), 1 - w).addScaledVector(C1(i), w)
          .addScaledVector(D0(j), 1 - u).addScaledVector(D1(j), u)
          .addScaledVector(P00, -(1 - u) * (1 - w)).addScaledVector(P10, -u * (1 - w))
          .addScaledVector(P01, -(1 - u) * w).addScaledVector(P11, -u * w);
        id = v.length; v.push(p);
      }
      grid[i].push(id);
    }
  }
  const faces = [];
  for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) faces.push([grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]);
  return faces;
}

// inner points move towards the average of their neighbours and back onto the model. Many rounds: a side with a
// notch makes the first grid (Coons) fold over the line; averaging pulls the folded points back inside. The
// directions the points are laid onto the skin with are renewed as the net unfolds.
function relax(v, faces, fixed, sk, rounds = 40) {
  const nb = new Map();
  for (const f of faces) f.forEach((a, k) => {
    const b = f[(k + 1) % f.length];
    (nb.get(a) || nb.set(a, new Set()).get(a)).add(b);
    (nb.get(b) || nb.set(b, new Set()).get(b)).add(a);
  });
  for (let r = 0; r < rounds; r++) {
    if (r % 5 === 0) sk.update(v, faces);
    const next = new Map();
    for (const [i, s] of nb) {
      if (fixed.has(i)) continue;
      const m = new THREE.Vector3();
      for (const j of s) m.add(v[j]);
      next.set(i, v[i].clone().lerp(m.multiplyScalar(1 / s.size), 0.6));
    }
    for (const [i, p] of next) v[i] = sk.onto(i, p);
  }
}

// The outer skin under each point, seen from outside along the net's own normal. A scan often has inner layers
// (the back of a raised plate, the inside of a shell): the closest model point of a net point that starts a little
// inside the head can be such a layer, up to 2 cm under the skin, and the preview vanished into the forehead.
// The direction leans on the whole net's direction (where the net folds, its own normal points sideways and the ray
// found the temple), and a hit further away than `jump` is not taken: then the closest model point.
const ray = new THREE.Raycaster();
ray.firstHitOnly = true;
function skinner(reach, jump) {
  const s = mk.surface;
  let nrm = []; let sign = 0;
  const sk = {
    update(v, faces) {
      nrm = v.map(() => new THREE.Vector3());
      for (const f of faces) { const n = faceNewell({ v }, f); for (const i of f) nrm[i].add(n); }
      const avg = nrm.reduce((a, n) => a.add(n.lengthSq() > 1e-20 ? n.clone().normalize() : n), new THREE.Vector3());
      if (!sign) {  // outward = away from the model's middle, decided once for the whole net
        const mid = s?.geo.boundingSphere?.center || new THREE.Vector3();
        sign = nrm.reduce((a, n, i) => a + n.dot(v[i].clone().sub(mid)), 0) < 0 ? -1 : 1;
      }
      avg.multiplyScalar(sign);
      if (avg.lengthSq() > 1e-20) avg.normalize();
      nrm = nrm.map((n) => {
        if (n.lengthSq() < 1e-20) return avg.clone();
        n.multiplyScalar(sign).normalize();
        return n.dot(avg) < 0.3 ? avg.clone() : n.addScaledVector(avg, 0.5).normalize();
      });
    },
    onto(i, p) {
      if (!s?.mesh || spaceMask() || !nrm[i] || nrm[i].lengthSq() < 0.5) return surfSnap(p).p;
      ray.set(p.clone().addScaledVector(nrm[i], reach), nrm[i].clone().negate());
      ray.far = reach * 3;
      const hit = ray.intersectObject(s.mesh, false)[0];
      return hit && hit.point.distanceTo(p) <= jump ? hit.point.clone() : surfSnap(p).p;
    },
  };
  return sk;
}
const spaceMask = () => !!mk.sel && !!mk.list.find((x) => x.id === mk.sel)?.space;

/** the filled net for closed guide line g with edges of about `len` metres: { v, faces, kind } or null */
export function fillFor(g, len) {
  if (!g || !g.closed || g.pts.length < 3) return null;
  const path = pathOf(g.pts, true, g.mode);
  if (path.length < 3) return null;
  const per = lenOf(path, true);
  if (!(per > 1e-6)) return null;
  const v = []; let faces = []; let fixed;
  const cs = corners(g, path);
  let kind;
  if (cs.length === 4) {  // four corners: a grid between them
    kind = 'grid';
    const loop = [...path, path[0]];
    const sides = cs.map((c, s) => {
      const d = cs[(s + 1) % 4];
      return d > c ? loop.slice(c, d + 1) : [...loop.slice(c, path.length), ...loop.slice(0, d + 1)];
    });
    const L = sides.map((s) => lenOf(s, false));
    const a = Math.max(1, Math.min(120, Math.round((L[0] + L[2]) / 2 / len)));
    const b = Math.max(1, Math.min(120, Math.round((L[1] + L[3]) / 2 / len)));
    const B = [];
    const at = path.pieces || [];  // where each guide point sits in the dense path
    sides.forEach((s, k) => {
      const c = cs[k]; const d = cs[(k + 1) % 4];
      const cuts = at.map((i) => (d > c ? (i > c && i < d ? i - c : -1) : (i > c ? i - c : i < d ? i + path.length - c : -1))).filter((i) => i > 0);
      const pts = resampleThrough(s, k % 2 ? b : a, cuts);
      for (const p of pts) { B.push(v.length); v.push(p.clone()); }
    });
    faces = coons(v, B, a, b);
    fixed = new Set(B);
  } else {  // round or free: one ring along the line, a square grid inside
    kind = 'circle';
    const k = Math.max(2, Math.min(60, Math.round(per / len / 4)));
    const N = 4 * k;
    const B = resampleThrough([...path, path[0]], N, (path.pieces || []).slice(1)).map((p) => { v.push(p.clone()); return v.length - 1; });
    const ctr = B.reduce((s, i) => s.add(v[i]), new THREE.Vector3()).multiplyScalar(1 / N);
    const h = per / N;
    const P = B.map((i, s) => {  // one step inwards, in the model's tangent plane
      const t = v[B[(s + 1) % N]].clone().sub(v[B[(s - 1 + N) % N]]);
      const nrm = modelSnap(v[i]).n || new THREE.Vector3(0, 1, 0);
      const d = new THREE.Vector3().crossVectors(nrm, t).normalize();
      if (d.dot(ctr.clone().sub(v[i])) < 0) d.negate();
      v.push(v[i].clone().addScaledVector(d, h));
      return v.length - 1;
    });
    faces = coons(v, P, k, k);
    for (let s = 0; s < N; s++) faces.push([B[s], B[(s + 1) % N], P[(s + 1) % N], P[s]]);
    fixed = new Set(B);
  }
  const sk = skinner(Math.max(len * 2, (mk.surface?.r || 1) * 0.06), Math.max(len * 1.5, (mk.surface?.r || 1) * 0.03));
  sk.update(v, faces);
  // the line's points too: onto the skin, then fixed. Points of a line drawn on the middle (X = 0) stay exactly
  // there, so a mirrored net shares them with its mirror image (a ray along a tilted normal moved them sideways)
  const midTol = mk.surface?.mid || 5e-4;
  for (let i = 0; i < v.length; i++) v[i] = fixed.has(i) && Math.abs(v[i].x) < midTol ? onMiddle(v[i]) : sk.onto(i, v[i]);
  relax(v, faces, fixed, sk);
  // face the model's outside
  const f0 = faces[Math.floor(faces.length / 2)];
  const c = f0.reduce((s, i) => s.add(v[i]), new THREE.Vector3()).multiplyScalar(1 / f0.length);
  const nm = modelSnap(c).n;
  if (nm && faceNewell({ v }, f0).dot(nm) < 0) faces = faces.map((f) => f.slice().reverse());
  return { v, faces, kind };
}
