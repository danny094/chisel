// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the binding "Glatt" of a mask (m.smooth = {mm, iter, points}): the listed points lie on the smoothed model
// (smoothsurface.js), so the mask follows the rough shape of a scan, not every dent. The other points keep
// their binding. Edits renumber the points: the list follows them by identity, and a point an edit adds becomes
// smooth when all its old neighbours are. Saving lays the smooth points onto the smoothed model.
import { roundsFor, smoothSnap } from './smoothsurface.js';
import { rulePosition } from './formrules.js';
import { planeOf } from './rigid.js';
import { isMid } from './surface.js';

const base = new WeakMap();

/** remember the points as they are now (after loading, undo, saving) */
export function trackSmooth(m) { base.set(m, m.v.slice()); }

export const smoothSet = (m) => new Set(m.smooth?.points || []);

/** bring the point list up to date after an edit renumbered the points */
export function reconcileSmooth(m) {
  const old = base.get(m);
  if (!m.smooth || !old) { trackSmooth(m); return; }
  const was = new Set(m.smooth.points.map((i) => old[i]).filter(Boolean));
  const known = new Set(old);
  const nb = new Map();
  for (const f of m.faces) f.forEach((a, k) => {
    const b = f[(k + 1) % f.length];
    (nb.get(a) || nb.set(a, new Set()).get(a)).add(b);
    (nb.get(b) || nb.set(b, new Set()).get(b)).add(a);
  });
  const pts = [];
  m.v.forEach((p, i) => {
    if (was.has(p)) { pts.push(i); return; }
    if (known.has(p)) return;
    const olds = [...(nb.get(i) || [])].map((j) => m.v[j]).filter((q) => known.has(q));
    if (olds.length && olds.every((q) => was.has(q))) pts.push(i);  // new point between smooth points
  });
  m.smooth = pts.length ? { ...m.smooth, points: pts } : null;
  trackSmooth(m);
}

/** the point on the smoothed model for point i at p, or null when i is not smooth (or has a stronger rule) */
export function smoothPoint(m, i, p) {
  if (m.space || !m.smooth || !m.smooth.points.includes(i)) return null;  // "Frei im Raum" wins
  if (rulePosition(m, i, p) || planeOf(m, i)) return null;  // free, plane and chain win
  const q = smoothSnap(p, m.smooth.iter);
  if (m.mirror && isMid(m, i)) q.x = 0;
  return q;
}

/** saving: every smooth point onto the smoothed model; returns how many moved */
export function settleSmooth(m) {
  if (!m.smooth || m.space) return 0;
  let n = 0;
  for (const i of m.smooth.points) {
    const q = smoothPoint(m, i, m.v[i]);
    if (q && q.distanceTo(m.v[i]) > 1e-7) { m.v[i].copy(q); n++; }
  }
  return n;
}

/** points become smooth (on = true) or not; mm sets the strength for the whole mask */
export function setSmooth(m, ids, on, mm) {
  const pts = smoothSet(m);
  for (const i of ids) on ? pts.add(i) : pts.delete(i);
  const keepMm = on ? mm : m.smooth?.mm ?? mm;
  m.smooth = pts.size ? { mm: keepMm, iter: roundsFor(keepMm), points: [...pts].sort((a, b) => a - b) } : null;
}

/** after Blender renumbered the points (Anwenden of a bevel): old index -> new index */
export function remapSmooth(m, vmap) {
  if (!m.smooth) return;
  const pts = [...new Set(m.smooth.points.map((i) => vmap[i]).filter((i) => i != null))];
  m.smooth = pts.length ? { ...m.smooth, points: pts.sort((a, b) => a - b) } : null;
}
