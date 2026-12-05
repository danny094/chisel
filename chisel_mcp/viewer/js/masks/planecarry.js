// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- a protected plane (or straight edge chain) moves as a whole when ALL its points move together: G Z on a
// whole flat panel lifts the panel instead of being blocked. A point that also belongs to a plane or chain which
// stays behind must stay on that one: lifting the top of a box along Z keeps the crease in the front side.
import { corners } from './formrules.js';
import { distance, fitPlane, linePoint } from './rulegeometry.js';
import { isMid } from './surface.js';

/** Map: point -> how far a position is from the planes/chains that stay behind (0 = fine), for every moving point
 *  that belongs to at least one plane or chain moving along completely. */
export function carriedPoints(md) {
  const { m } = md;
  const rules = m.form_rules;
  const out = new Map();
  if (!rules || (!rules.planes.length && !rules.lines.length)) return out;
  const moving = new Set(md.idx);
  if (m.mirror) for (const i of md.idx) moving.add(m.mir[i]);
  const groups = [...rules.planes.map((patch) => ({ ids: corners(m, patch), plane: true })),
    ...rules.lines.map((ids) => ({ ids, plane: false }))];
  for (const g of groups) g.full = g.ids.every((i) => moving.has(i));
  for (const i of moving) {
    const mine = groups.filter((g) => g.ids.includes(i));
    if (!mine.some((g) => g.full)) continue;
    const stay = mine.filter((g) => !g.full).map((g) => {
      if (g.plane) { const q = fitPlane(g.ids.map((k) => m.v[k])); return (p) => Math.abs(distance(q, p)); }
      const a = m.v[g.ids[0]].clone(); const b = m.v[g.ids.at(-1)].clone();
      return (p) => p.distanceTo(linePoint(a, b, p));
    });
    if (m.mirror && isMid(m, i)) stay.push((p) => Math.abs(p.x));  // the middle stays on X = 0 (Spiegelmitte)
    out.set(i, (p) => stay.reduce((d, f) => Math.max(d, f(p)), 0));
  }
  return out;
}
