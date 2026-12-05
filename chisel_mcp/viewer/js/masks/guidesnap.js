// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- guide lines as snap targets for mask points (snap.js): the corner points of every visible guide line and the
// line itself (also its curves), and their mirror copies when a line is mirrored. Like Blender's "Face Project" and
// Maya's Quad Draw, the spot found on the line goes onto the model along the view ray: it sits exactly under the line
// as you see it and stays on the form (a guide line rests on the high spots like a ruler and floats over dips; taking
// its exact position lifted the mask off the form and made slanted faces). Shift held: exactly on the line instead.
// Guide lines never change: there is nothing to commit on drop.
import { ui } from '../core.js';
import { pathOf } from '../guides/draw.js';
import { gl } from '../guides/state.js';
import { mirrorX, surfSnap, surfaceHit } from './surface.js';

let shift = false;  // held while snapping: exactly on the line
window.addEventListener('keydown', (e) => { if (e.key === 'Shift') shift = true; }, true);
window.addEventListener('keyup', (e) => { if (e.key === 'Shift') shift = false; }, true);
window.addEventListener('blur', () => { shift = false; });

/** where a spot on a guide line goes: { p, exact }. at = the projector of the snap field (screen coordinates) */
export function guideOnModel(p, at) {
  if (shift) return { p: p.clone(), exact: true };
  const [x, y] = at(p);
  const hit = surfaceHit({ clientX: x, clientY: y });
  const near = surfSnap(p).p;
  // the ray may pass the model's edge and hit something far behind (a wall behind a roof): then the nearest spot
  if (!hit || hit.p.distanceTo(p) > Math.max(near.distanceTo(p) * 3, 0.005)) return { p: near, exact: false };
  return { p: hit.p, exact: false };
}

const same = (p) => p;

/** on screen (at = projector): { pts: [{x, y, p, pair}], lines: [{P: world points, s: screen points, pair}] };
 * pair = the line is mirrored, so a mirrored mask's partner point lands on the mirror copy exactly */
export function guideTargets(at) {
  const pts = []; const lines = [];
  if (ui.mode !== 'full') return { pts, lines };
  for (const g of gl.list) {
    if (gl.off.has(g.id) || !g.pts?.length) continue;
    const path = g.path || pathOf(g.pts, g.closed, g.mode);
    for (const f of g.mirror ? [same, mirrorX] : [same]) {
      for (const q of g.pts) {
        const p = f(q.p); const s = at(p);
        if (s[2] <= 1) pts.push({ x: s[0], y: s[1], p, pair: !!g.mirror });
      }
      if (path.length > 1) {
        const P = path.map(f);
        lines.push({ P, s: P.map(at), pair: !!g.mirror });
      }
    }
  }
  return { pts, lines };
}

/** the nearest spot on a guide line seen at (x, y) closer than `limit` pixels: { p, d, pair } or null */
export function nearestGuideSpot(lines, x, y, limit) {
  let best = null;
  for (const { P, s, pair } of lines) {
    for (let k = 0; k + 1 < s.length; k++) {
      const [ax, ay, az] = s[k]; const [bx, by, bz] = s[k + 1];
      if (az > 1 || bz > 1) continue;
      const dx = bx - ax; const dy = by - ay; const L = dx * dx + dy * dy;
      const u = L > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
      const d = Math.hypot(ax + dx * u - x, ay + dy * u - y);
      if (d < limit && (!best || d < best.d)) best = { d, p: P[k].clone().lerp(P[k + 1], u), pair };
    }
  }
  return best;
}
