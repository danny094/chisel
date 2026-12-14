// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- what is under the mouse: a point of a guide line, or the line itself (screen space, like the mask points).
// With the tool off only the selected line's points can be taken (the white dots); a line can always be clicked.
import { maskActive } from '../masks/input.js';
import { screenOf } from '../masks/pick.js';
import { paint } from '../paint.js';
import { root } from '../scene.js';
import { ui } from '../core.js';
import { gl } from './state.js';

// editing (choose, move, G, Entf) works in Full Mode whenever no mask is being edited; drawing needs the tool
export const editActive = () => document.body.dataset.meshMode !== 'edit' && ui.mode === 'full' && !!root && !paint.on && !maskActive() &&
  (gl.on || !document.body.classList.contains('object-studio'));
export const guidesActive = () => editActive() && gl.on;

export const near = (p, e, r = 11) => { const [x, y, z] = screenOf(p); return z <= 1 && Math.hypot(x - e.clientX, y - e.clientY) < r; };

export function pickPoint(e) {  // a point of a shown, unlocked line under the cursor (the selected line wins)
  const order = [...gl.list].sort((a, b) => (b.id === gl.sel) - (a.id === gl.sel));
  for (const g of order) {
    if (gl.off.has(g.id) || g.locked || (!gl.on && g.id !== gl.sel)) continue;
    const i = g.pts.findIndex((q) => near(q.p, e));
    if (i >= 0) return { g, i };
  }
  return null;
}

export function pickLine(e, radius = 7) {  // the shown line closest to the cursor, within a few pixels
  let best = null; let bd = radius;
  for (const g of gl.list) {
    if (gl.off.has(g.id) || !g.path) continue;
    const sc = g.path.map(screenOf);
    for (let k = 0; k < sc.length - 1; k++) {
      const [ax, ay, az] = sc[k]; const [bx, by, bz] = sc[k + 1];
      if (az > 1 || bz > 1) continue;
      const dx = bx - ax; const dy = by - ay;
      const u = Math.max(0, Math.min(1, ((e.clientX - ax) * dx + (e.clientY - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + u * dx - e.clientX, ay + u * dy - e.clientY);
      if (d < bd) { bd = d; best = g; }
    }
  }
  return best;
}
