// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- quad helpers shared by "Netz aufräumen", "Vierecke bilden" and the mesh view: corner angles, slivers, poles,
// cutting the best quad off an n-gon, joining triangle pairs.
import * as THREE from 'three';
import { splitFace } from './edit.js';
import { copyGroup } from './facegroups.js';
import { edgesOf } from './pick.js';
import { ekey } from './state.js';

export const STRAIGHT = 160;
export function cornerAngle(m, f, k) {
  const p = m.v[f[k]];
  const a = m.v[f[(k - 1 + f.length) % f.length]].clone().sub(p);
  const b = m.v[f[(k + 1) % f.length]].clone().sub(p);
  return THREE.MathUtils.radToDeg(a.angleTo(b));
}
export function isSliver(m, f) {  // a quad squeezed flat: one corner almost straight
  return f.length === 4 && f.some((_, k) => cornerAngle(m, f, k) > 170);
}
export function quadWarp(m, q) {  // how far a quad is folded: angle between its two triangles (0 = flat)
  const [a, b, c, d] = q.map((i) => m.v[i]);
  const n1 = b.clone().sub(a).cross(c.clone().sub(a));
  const n2 = c.clone().sub(a).cross(d.clone().sub(a));
  const w1 = THREE.MathUtils.radToDeg(n1.angleTo(n2));
  const n3 = b.clone().sub(a).cross(d.clone().sub(a));
  const n4 = c.clone().sub(b).cross(d.clone().sub(b));
  return Math.max(w1, THREE.MathUtils.radToDeg(n3.angleTo(n4)));
}
export function polyNormal(m, f) {  // Newell: length = twice the area, direction = the side the face looks to
  const n = new THREE.Vector3();
  f.forEach((x, k) => n.add(m.v[x].clone().cross(m.v[f[(k + 1) % f.length]])));
  return n;
}
export function reflexCorners(m, f) {  // corners that clearly point inwards (a dent of 6 degrees or more), as positions in f
  const n = polyNormal(m, f);
  const len = n.length() || 1;
  return f.map((_, k) => k).filter((k) => {
    const p = m.v[f[k]];
    const a = m.v[f[(k - 1 + f.length) % f.length]].clone().sub(p);
    const b = m.v[f[(k + 1) % f.length]].clone().sub(p);
    return a.clone().cross(b).dot(n) > 0.1 * a.length() * b.length() * len;  // not noise of a bent quad
  });
}
export function polesOf(m) {
  const adj = m.v.map(() => new Set()); const use = new Map();
  for (const f of m.faces) for (let k = 0; k < f.length; k++) {
    const a = f[k]; const b = f[(k + 1) % f.length];
    adj[a].add(b); adj[b].add(a);
    use.set(ekey(a, b), (use.get(ekey(a, b)) || 0) + 1);
  }
  const border = new Set();
  for (const [key, n] of use) if (n === 1) key.split(',').forEach((x) => border.add(Number(x)));
  return m.v.map((_, i) => i).filter((i) => !border.has(i) && adj[i].size && adj[i].size !== 4);
}
// a big face (a dense row meeting a coarse face): cut off the best-shaped quad, repeat until it is small
export function peelQuad(m, f, loose = false) {
  let best = null;
  const n = f.length;
  const [hi, lo] = loose ? [178, 15] : [160, 30];  // strict first; a second, looser pass for awkward faces
  for (let i = 0; i < n; i++) {
    const j = (i + 3) % n;  // corners i..j (4 of them) become one quad, the rest keeps n - 2
    const quad = [f[i], f[(i + 1) % n], f[(i + 2) % n], f[j]];
    const angles = quad.map((_, k) => cornerAngle(m, quad, k));
    if (Math.max(...angles) > hi || Math.min(...angles) < lo || quadWarp(m, quad) > 40) continue;
    const score = angles.reduce((sum, x) => sum + Math.abs(x - 90), 0);
    if (!best || score < best.score) best = { score, a: f[i], b: f[j] };
  }
  if (!best || !splitFace(m, best.a, best.b)) return false;
  const pa = m.mir[best.a]; const pb = m.mir[best.b];
  if (m.mirror && ekey(pa, pb) !== ekey(best.a, best.b)) splitFace(m, pa, pb);
  return true;
}
export function trisToQuads(m, opt = {}) {  // opt.inside(face): only faces it accepts; opt.warp: max fold in degrees
  let n = 0;
  for (let guard = 0; guard < 500; guard++) {
    let best = null;
    for (const [key, fs] of edgesOf(m)) {
      if (fs.length !== 2) continue;
      const f1 = m.faces[fs[0]]; const f2 = m.faces[fs[1]];
      if (f1.length !== 3 || f2.length !== 3) continue;
      if (opt.inside && !(opt.inside(f1) && opt.inside(f2))) continue;
      const [p, q] = key.split(',').map(Number);
      const k = f1.indexOf(p);
      const [a, b] = f1[(k + 1) % 3] === q ? [p, q] : [q, p];  // f1 walks a -> b
      const r1 = f1.find((x) => x !== a && x !== b); const r2 = f2.find((x) => x !== a && x !== b);
      const quad = [a, r2, b, r1];
      const angles = quad.map((_, i) => cornerAngle(m, quad, i));
      if (Math.max(...angles) > 165 || Math.min(...angles) < 25 || quadWarp(m, quad) > (opt.warp ?? 40)) continue;
      if (reflexCorners(m, quad).length) continue;  // a dented quad is worse than two triangles
      const score = angles.reduce((sum, x) => sum + Math.abs(x - 90), 0);
      if (!best || score < best.score) best = { score, fs, quad };
    }
    if (!best) break;
    const drop = new Set(best.fs);
    const add = [copyGroup(m.faces[best.fs[0]], best.quad)];
    if (m.mirror) {  // the same pair on the other side (else the sides drift apart and mirroring stops working)
      const [a, r2, b, r1] = best.quad;
      const want = new Set([a, r2, b, r1].map((i) => m.mir[i]));
      if (want.size === 4 && ![...want].every((i) => [a, r2, b, r1].includes(i))) {
        const tw = m.faces.map((f, i) => [f, i]).filter(([f, i]) => f.length === 3 && !drop.has(i) && f.every((x) => want.has(x)));
        if (tw.length === 2) { tw.forEach(([, i]) => drop.add(i)); add.push(copyGroup(tw[0][0], [m.mir[r1], m.mir[b], m.mir[r2], m.mir[a]])); }
      }
    }
    m.faces = m.faces.filter((_, i) => !drop.has(i));
    m.faces.push(...add);
    n += add.length;
  }
  return n;
}
