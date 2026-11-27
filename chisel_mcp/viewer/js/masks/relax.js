// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { $, ui } from '../core.js';
import { screenOf } from './pick.js';
import { ekey, maskById } from './state.js';
import { isMid, mirrorX, onMiddle, surfSnap } from './surface.js';
import { key, mk, renderer, vp } from '../scene.js';

// ---- smoothing brush (Shift + drag, like Maya Quad Draw / RetopoFlow Relax): points under the brush move toward
// the middle of their neighbours, only ALONG the surface (no shrinking) and are laid back onto the original.
// Held still: the border (option), points shared with another mask (their common border must stay), the middle
// line keeps X = 0; with "Spiegeln" the other side follows. One stroke = one undo step.
export const relax = { radius: 45, strength: 0.45, border: true };
export function relaxStart(m) {
  const adj = m.v.map(() => new Set());
  const edgeUse = new Map();
  for (const f of m.faces) for (let k = 0; k < f.length; k++) {
    const a = f[k]; const b = f[(k + 1) % f.length];
    adj[a].add(b); adj[b].add(a);
    const key = ekey(a, b);
    edgeUse.set(key, (edgeUse.get(key) || 0) + 1);
  }
  const border = new Set(); const badj = m.v.map(() => new Set());
  for (const [key, n] of edgeUse) {
    if (n !== 1) continue;
    const [a, b] = key.split(',').map(Number);
    border.add(a); border.add(b); badj[a].add(b); badj[b].add(a);
  }
  const others = mk.list.filter((x) => x.id !== m.id).flatMap((x) => x.v);
  const shared = new Set();
  m.v.forEach((p, i) => { if (others.some((q) => q.distanceTo(p) < 1e-6)) shared.add(i); });
  return { adj, border, badj, shared, moved: false };
}
export function relaxAt(st, m, x, y) {
  const view = mk.views.get(m.id);
  const vpos = view?.userData.vpos; const vis = view?.userData.vis;
  if (!vpos || vpos.length !== m.v.length) return;
  const R = relax.radius;
  const hits = [];
  vpos.forEach((q, i) => {
    if (vis && !vis[i]) return;
    const [sx, sy, sz] = screenOf(q);
    if (sz > 1) return;
    const d = Math.hypot(sx - x, sy - y);
    if (d < R) hits.push([i, 1 - (d / R) ** 2]);
  });
  const moves = [];
  for (const [i, fall] of hits) {
    if (st.shared.has(i)) continue;
    const onBorder = st.border.has(i);
    if (onBorder && relax.border) continue;
    const nb = onBorder ? st.badj[i] : st.adj[i];  // a border point only slides along the border
    if (nb.size < 2) continue;
    const avg = new THREE.Vector3();
    for (const j of nb) avg.add(m.v[j]);
    avg.multiplyScalar(1 / nb.size);
    const delta = avg.sub(m.v[i]);
    const n = surfSnap(m.v[i]).n;
    if (n) delta.addScaledVector(n, -delta.dot(n));  // tangential only: no shrinking into the surface
    moves.push([i, m.v[i].clone().addScaledVector(delta, relax.strength * fall)]);
  }
  for (const [i, p] of moves) {
    m.v[i].copy(m.mirror && isMid(m, i) ? onMiddle(p) : surfSnap(p).p);
    const j = m.mir[i];
    if (m.mirror && j !== i && !st.shared.has(j)) m.v[j].copy(surfSnap(mirrorX(m.v[i])).p);
  }
  if (moves.length) { st.moved = true; mk.dirty.add(m.id); }
}
export function relaxCursor(e) {
  const el = $('relaxCursor');
  const on = !!e && (e.shiftKey || mk.tool === 'relax') && !mk.creating && !!maskById(mk.sel) && ui.mode === 'full' && e.target === renderer.domElement;
  el.hidden = !on;
  vp.classList.toggle('relaxing', on);
  if (!on) return;
  const r = vp.getBoundingClientRect();
  el.style.left = (e.clientX - r.left) + 'px';
  el.style.top = (e.clientY - r.top) + 'px';
  el.style.width = el.style.height = relax.radius * 2 + 'px';
}
$('relaxRadius').addEventListener('input', (e) => { relax.radius = Number(e.target.value); });
$('relaxStrength').addEventListener('input', (e) => { relax.strength = Number(e.target.value) / 100; });
$('relaxBorder').addEventListener('change', (e) => { relax.border = e.target.checked; });
window.addEventListener('keyup', (e) => { if (e.key === 'Shift') relaxCursor(null); });
