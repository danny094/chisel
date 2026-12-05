// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- "Gerade" stays on while drawing: a face that is new since the last save is sorted in on its own.
// A new face next to a protected plane joins it when the model under it lies in that plane (same `angle` and
// `dev` as the box, straight.js) or when it was drawn into that plane itself (E on an edge of a plane that was
// lifted off the model); the remaining flat new faces may form new planes of their own. Their points
// move onto their planes (a point of two planes onto the crease), everything else stays organic. Faces seen once
// are never looked at again, so a face that stayed organic stays organic until "Gerade" is switched on anew.
import { corners, emptyRules } from './formrules.js';
import { ekey } from './state.js';
import { aligned, fit, flatEnough, meet, planStraight, samples, worst } from './straight.js';
import { distance } from './rulegeometry.js';
import { isMid } from './surface.js';

const ids = new WeakMap();
let nextId = 1;
const vid = (p) => { let k = ids.get(p); if (!k) { k = nextId++; ids.set(p, k); } return k; };
const sig = (m, f) => f.map((i) => vid(m.v[i])).sort((a, b) => a - b).join(',');  // a face by its points' identity
const known = new WeakMap();

/** the faces as they are now count as seen (after loading, undo, saving, Anwenden) */
export function trackStraight(m) { known.set(m, new Set(m.faces.map((f) => sig(m, f)))); }

/** sort the new faces of a "Gerade" mask into planes; moves points and sets m.form_rules. Returns how many joined. */
export function autoStraight(m) {
  const seen = known.get(m);
  if (!m.straight || !seen) { trackStraight(m); return 0; }
  const rules = structuredClone(m.form_rules || emptyRules());
  const taken = new Set([...rules.free, ...rules.planes.flat()]);
  const fresh = m.faces.map((_, fi) => fi).filter((fi) => !seen.has(sig(m, m.faces[fi])) && !taken.has(fi));
  trackStraight(m);
  if (!fresh.length) return 0;
  const dev = m.straight.dev / 1000; const cosA = Math.cos(m.straight.angle * Math.PI / 180);
  const bend = m.straight.angle * Math.PI / 180;
  // the existing planes, from their (exact) corners; an axis plane stays exactly on its axis
  const planes = rules.planes.map((patch) => { const pts = corners(m, patch).map((i) => m.v[i]); const q = fit(pts); return q && aligned(q, pts, 1e-7); });
  const groupOf = new Map();
  rules.planes.forEach((patch, k) => patch.forEach((fi) => groupOf.set(fi, k)));
  const S = new Map(); const own = new Map(); const drawn = new Map();
  for (const fi of fresh) {
    const pts = samples(m, m.faces[fi]); const q = fit(pts);
    if (flatEnough(q, pts, dev, bend)) { S.set(fi, pts); own.set(fi, q); }
    const cs = m.faces[fi].map((i) => m.v[i]); const qc = fit(cs);
    if (qc && worst(qc, cs) <= dev) drawn.set(fi, { q: qc, pts: cs });
  }
  if (!own.size && !drawn.size) return 0;
  const fits = (fi, pl) => {  // the model under the face, or the face as drawn, lies in the plane
    const q = own.get(fi); const d = drawn.get(fi);
    return (q && Math.abs(q.n.dot(pl.n)) >= cosA && worst(pl, S.get(fi)) <= dev)
      || (d && Math.abs(d.q.n.dot(pl.n)) >= cosA && worst(pl, d.pts) <= dev);
  };
  const nb = new Map();
  m.faces.forEach((f, fi) => f.forEach((a, k) => { const e = ekey(a, f[(k + 1) % f.length]); (nb.get(e) || nb.set(e, []).get(e)).push(fi); }));
  const next = (fi) => m.faces[fi].flatMap((a, k) => nb.get(ekey(a, m.faces[fi][(k + 1) % m.faces[fi].length])).filter((g) => g !== fi));
  // 1. join a neighbouring plane (repeatedly: a strip of new faces grows out of the plane)
  const joined = new Set();
  for (let changed = true; changed;) {
    changed = false;
    for (const fi of new Set([...own.keys(), ...drawn.keys()])) {
      if (joined.has(fi)) continue;
      for (const h of next(fi)) {
        const k = groupOf.get(h); const pl = k == null ? null : planes[k];
        if (!pl || !fits(fi, pl)) continue;
        rules.planes[k].push(fi); groupOf.set(fi, k); joined.add(fi); changed = true;
        break;
      }
    }
  }
  // 2. the other flat new faces may form planes of their own
  const rest = new Set([...own.keys()].filter((fi) => !joined.has(fi)));
  if (rest.size) {
    const plan = planStraight(m, m.straight.angle, m.straight.dev, rest, rules);
    if (!plan.error) plan.groups.forEach((g, j) => { rules.planes.push(g); planes.push(plan.planes[j]); });
  }
  // 3. the points of the sorted-in faces onto their planes; a point that would jump (nearly parallel planes)
  // or finds no exact place (two parallel planes, a step) leaves its new faces organic
  const limit = Math.max(20 * dev, 0.002);
  const isNew = new Set(fresh);
  let moves;
  for (let round = 0; round < 32; round++) {
    const at = new Map();
    rules.planes.forEach((patch, k) => { for (const fi of patch) for (const i of m.faces[fi]) (at.get(i) || at.set(i, new Set()).get(i)).add(k); });
    const touched = new Set(rules.planes.flat().filter((fi) => isNew.has(fi)).flatMap((fi) => m.faces[fi]));
    moves = new Map(); let bad = null;
    for (const i of touched) {
      const mine = [...at.get(i)].map((k) => planes[k]);
      const p = meet(m.v[i], mine);
      if (m.mirror && isMid(m, i)) p.x = 0;
      if (p.distanceTo(m.v[i]) > limit || mine.some((pl) => Math.abs(distance(pl, p)) > 1e-7)) { bad = i; break; }
      if (p.distanceTo(m.v[i]) > 1e-9) moves.set(i, p);
    }
    if (bad == null) break;
    rules.planes = rules.planes.map((patch) => patch.filter((fi) => !(isNew.has(fi) && m.faces[fi].includes(bad))));
    moves = new Map();
  }
  const kept = new Set(rules.planes.flat().filter((fi) => isNew.has(fi)));
  if (!kept.size) return 0;
  // planes left empty go (with their plane), the others keep their order
  const live = rules.planes.map((p) => p.length > 0);
  rules.planes = rules.planes.filter((_, k) => live[k]);
  for (const [i, p] of moves) m.v[i].copy(p);
  m.form_rules = rules; m.preciseFormEdit = true;
  return kept.size;
}
