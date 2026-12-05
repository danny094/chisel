// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- "Gerade": find the flat parts of a mask and plan them as protected planes (formrules.js).
// A face counts as flat when the MODEL under it is flat: points sampled on the model (corners, edge middles,
// centre) lie within `dev` of one plane AND the model bends by less than `angle` across them (an arc of bend θ
// over the length L rises L·θ/8 above its chord), so the small faces on a cylinder or a rounding never count.
// Flat neighbours join a region while the whole region still passes both tests, so a rounding of many small
// steps (a bevel) never joins: it drifts away from the plane step by step. A plane within 5° of X/Y/Z is aligned exactly, if the model still lies within
// `dev` of the aligned plane (a slightly tilted part stays tilted). A point shared by two
// planes lands on their crossing line, so the crease between them is straight.
import * as THREE from 'three';
import { AXIS } from './axis.js';
import { emptyRules } from './formrules.js';
import { distance, fitPlane } from './rulegeometry.js';
import { surfSnap } from './surface.js';
import { ekey } from './state.js';

const AXIS_SNAP = Math.cos(5 * Math.PI / 180);
const key = (f) => f.slice().sort((a, b) => a - b).join(',');
const mirrorX = (p) => new THREE.Vector3(-p.x, p.y, p.z);

export function samples(m, f) {  // points on the model under a face
  const pts = f.map((i) => m.v[i]);
  const c = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
  const out = [...pts, c];
  pts.forEach((p, k) => out.push(p.clone().lerp(pts[(k + 1) % pts.length], 0.5), p.clone().lerp(c, 0.5)));
  return out.map((p) => surfSnap(p).p);
}
export const worst = (q, pts) => pts.reduce((d, p) => Math.max(d, Math.abs(distance(q, p))), 0);
function extent(pts) {
  const lo = pts[0].clone(); const hi = pts[0].clone();
  for (const p of pts) { lo.min(p); hi.max(p); }
  return lo.distanceTo(hi);
}
export const flatEnough = (q, pts, dev, bend) => q && worst(q, pts) <= Math.min(dev, extent(pts) * bend / 8);
export function fit(pts) {
  try { return fitPlane(pts); } catch { return null; }
}
export function aligned(q, pts, dev) {  // close to X/Y/Z and the model allows it: exactly that axis
  for (const a of Object.values(AXIS)) {
    const c = q.n.dot(a);
    const r = { o: q.o, n: a.clone().multiplyScalar(Math.sign(c)) };
    if (Math.abs(c) >= AXIS_SNAP && worst(r, pts) <= dev) return r;
  }
  return q;
}

// the point where its planes meet: one plane = projection, two = the closest point on their crossing line,
// three or more = the least-squares point, starting from where it is
export function meet(p, planes) {
  let q = p.clone();
  for (let pass = 0; pass < 64; pass++) {
    let moved = 0;
    for (const pl of planes) { const d = distance(pl, q); q.addScaledVector(pl.n, -d); moved = Math.max(moved, Math.abs(d)); }
    if (moved < 1e-9) break;
  }
  return q;
}

/** Plan "Gerade" for a mask: { groups (face lists), planes, moves (point -> target), rules } or { error }.
 *  only: look at these faces alone (new faces, straightauto.js); base: the rules to add the planes to. */
export function planStraight(m, angleDeg = 3, devMm = 0.3, only = null, base = m.form_rules) {
  const dev = devMm / 1000; const bend = angleDeg * Math.PI / 180; const cosA = Math.cos(bend);
  const rules = structuredClone(base || emptyRules());
  const taken = new Set([...rules.free, ...rules.planes.flat()]);  // free faces (bevels) and existing planes stay
  const S = m.faces.map((f, fi) => (taken.has(fi) || (only && !only.has(fi)) ? null : samples(m, f)));
  const own = m.faces.map((_, fi) => { const q = S[fi] && fit(S[fi]); return flatEnough(q, S[fi], dev, bend) ? q : null; });
  const byKey = new Map(m.faces.map((f, i) => [key(f), i]));
  const twin = m.faces.map((f) => (m.mirror ? byKey.get(key(f.map((i) => m.mir[i]))) : undefined));
  const nb = new Map();
  m.faces.forEach((f, fi) => f.forEach((a, k) => { const e = ekey(a, f[(k + 1) % f.length]); (nb.get(e) || nb.set(e, []).get(e)).push(fi); }));
  const next = (fi) => m.faces[fi].flatMap((a, k) => nb.get(ekey(a, m.faces[fi][(k + 1) % m.faces[fi].length])).filter((g) => g !== fi));
  const side = (fi) => m.faces[fi].reduce((s, i) => s + m.v[i].x, 0) / m.faces[fi].length;
  const area = (fi) => { const t = m.faces[fi].map((i) => m.v[i]); let a = 0; for (let k = 1; k < t.length - 1; k++) a += t[k].clone().sub(t[0]).cross(t[k + 1].clone().sub(t[0])).length(); return a; };
  // mirrored masks: grow on the +X side (and across the middle), the other side gets the mirror image
  const usable = (fi) => own[fi] && (!m.mirror || twin[fi] === undefined || side(fi) >= -1e-6 || twin[fi] === fi);
  const seeds = m.faces.map((_, i) => i).filter(usable).sort((a, b) => area(b) - area(a));
  const group = new Map(); const out = [];
  for (const s of seeds) {
    if (group.has(s)) continue;
    const g = [s]; let pts = S[s].slice(); let q = own[s];
    group.set(s, out.length);
    for (let k = 0; k < g.length; k++) for (const h of next(g[k])) {
      if (group.has(h) || !usable(h) || Math.abs(own[h].n.dot(q.n)) < cosA) continue;
      const all = pts.concat(S[h]); const q2 = fit(all);
      if (!flatEnough(q2, all, dev, bend)) continue;
      g.push(h); group.set(h, out.length); pts = all; q = q2;
    }
    out.push({ faces: g, pts });
  }
  const groups = []; const planes = [];
  for (const { faces, pts } of out) {
    if (!m.mirror) { groups.push(faces); planes.push(aligned(fit(pts), pts, dev)); continue; }
    const mirrored = faces.map((fi) => twin[fi]);
    if (mirrored.includes(undefined)) continue;  // its mirror side is missing: leave it organic
    if (mirrored.some((fi) => faces.includes(fi))) {  // across the middle: one plane, symmetric
      const all = [...new Set([...faces, ...mirrored])];
      const both = pts.concat(pts.map(mirrorX));
      const q = fit(both);
      if (!q) continue;
      q.n.x = 0; q.n.normalize(); q.o.x = 0;
      groups.push(all); planes.push(aligned(q, both, dev));
    } else {
      const q = aligned(fit(pts), pts, dev);
      groups.push(faces); planes.push(q);
      groups.push(mirrored); planes.push({ o: mirrorX(q.o), n: mirrorX(q.n) });
    }
  }
  // two nearly parallel planes meet far away: such a point would jump. Then the smaller region (and its
  // mirror twin) stays organic, until every point moves by at most `limit`.
  const limit = Math.max(20 * dev, 0.002);
  const alive = groups.map(() => true);
  let moves;
  for (let round = 0; round <= groups.length; round++) {
    const at = new Map();  // point -> its planes
    groups.forEach((g, k) => { if (alive[k]) for (const fi of g) for (const i of m.faces[fi]) (at.get(i) || at.set(i, new Set()).get(i)).add(k); });
    moves = new Map();
    let bad = null;
    for (const [i, ks] of at) {
      const p = meet(m.v[i], [...ks].map((k) => planes[k]));
      if (m.mirror && m.mir[i] === i && Math.abs(m.v[i].x) < 5e-4) p.x = 0;
      if (p.distanceTo(m.v[i]) > limit && ks.size > 1) { bad = [...ks]; break; }
      if (p.distanceTo(m.v[i]) > 1e-7) moves.set(i, p);
    }
    if (!bad) break;
    const k = bad.sort((a, b) => groups[a].length - groups[b].length)[0];
    alive[k] = false;
    const tw = groups.findIndex((g, j) => j !== k && alive[j] && g.length === groups[k].length && g.every((fi) => groups[k].includes(twin[fi])));
    if (tw >= 0) alive[tw] = false;
  }
  const kept = groups.filter((_, k) => alive[k]);
  if (!kept.length) return { error: 'Keine (weiteren) flachen Bereiche gefunden: das Modell unter den Flächen ist nicht eben genug.' };
  for (const g of kept) rules.planes.push(g);
  return { groups: kept, planes: planes.filter((_, k) => alive[k]), moves, rules };
}
