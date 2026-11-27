// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { inView } from './snap.js';
import { ekey } from './state.js';
import { camera, key, mk, renderer } from '../scene.js';

// ---- picking in screen space (the points are small; a ray would rarely hit one)
export function screenOf(p) {
  const rect = renderer.domElement.getBoundingClientRect();
  const v = p.clone().project(camera);
  return [rect.left + (v.x + 1) / 2 * rect.width, rect.top + (1 - v.y) / 2 * rect.height, v.z];
}
export function pickVertex(e, m, skip = -1, radius = 14) {
  if (!m) return -1;
  const view = mk.views.get(m.id);
  const vpos = view?.userData.vpos?.length === m.v.length ? view.userData.vpos : m.v;
  const vis = view?.userData.vis?.length === m.v.length ? view.userData.vis : null;
  let best = -1; let bd = radius;
  vpos.forEach((p, i) => {
    if (i === skip || (vis && !vis[i])) return;
    const [x, y, z] = screenOf(p);
    if (z > 1) return;
    const d = Math.hypot(x - e.clientX, y - e.clientY);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
export function edgesOf(m) {
  const map = new Map();
  m.faces.forEach((f, fi) => {
    for (let k = 0; k < f.length; k++) {
      const key = ekey(f[k], f[(k + 1) % f.length]);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(fi);
    }
  });
  return map;
}
export function pickEdge(e, m) {
  if (!m) return null;
  const epoly = mk.views.get(m.id)?.userData.epoly;
  if (!epoly) return null;
  let best = null; let bd = 9;
  for (const { a, b, line, border } of epoly.values()) {
    if (!m.v[a] || !m.v[b]) continue;
    const sc = line.map(screenOf);
    const n = line.length - 1;
    for (let k = 0; k < n; k++) {
      const [ax, ay, az] = sc[k]; const [bx, by, bz] = sc[k + 1];
      if (az > 1 || bz > 1) continue;
      const dx = bx - ax; const dy = by - ay;
      const u = Math.max(0, Math.min(1, ((e.clientX - ax) * dx + (e.clientY - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + u * dx - e.clientX, ay + u * dy - e.clientY);
      const t = (k + u) / n;
      if (d < bd && t > 0.06 && t < 0.94) {
        const on3 = line[k].clone().lerp(line[k + 1], u);
        if (!inView(on3)) continue;
        best = { a, b, t, p: m.v[a].clone().lerp(m.v[b], t), border };
        bd = d;
      }
    }
  }
  return best;
}
