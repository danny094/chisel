// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the sculpt brushes: pure math on the position array (object space of the Blender object), no three.js.
// One dab = gather the points inside the brush sphere, weight them with a soft falloff, move them. Normals come
// from the caller (vertex normals of the last frame). Mirror is the caller's job (a second dab at -x).

/** brush list in toolbar order: id, German name, key, how it moves the surface */
export const BRUSHES = [
  { id: 'draw', name: 'Zeichnen', key: 'D', tip: 'Baut entlang des Strichs weich auf (Alt: trägt ab)' },
  { id: 'clay', name: 'Ton', key: 'C', tip: 'Trägt flache Tonschichten auf, Kuppen bleiben stehen' },
  { id: 'crease', name: 'Falte', key: 'E', tip: 'Schmale, scharfe Rille (Alt: scharfer Grat)' },
  { id: 'inflate', name: 'Aufblasen', key: 'I', tip: 'Bläht die Fläche entlang ihrer eigenen Richtung auf (Alt: schrumpfen)' },
  { id: 'pinch', name: 'Kneifen', key: 'P', tip: 'Zieht die Fläche zur Mitte des Pinsels zusammen, Kanten werden scharf' },
  { id: 'flatten', name: 'Abflachen', key: 'F', tip: 'Drückt Hügel und Dellen auf eine Ebene' },
  { id: 'smooth', name: 'Glätten', key: 'S', tip: 'Glättet Unebenheiten (jederzeit mit gedrückter Umschalttaste)' },
  { id: 'move', name: 'Bewegen', key: 'G', tip: 'Zieht einen großen Bereich mit, ohne die Form zu glätten' },
];

/** smooth falloff 1 at the centre, 0 at the rim (same curve as sculpt_region "smooth") */
const fall = (d) => (d >= 1 ? 0 : (1 - d) * (1 - d) * (1 + 2 * d));

/** points within radius r of c: {idx, w} (w already weighted with the falloff). cand: only look at these points
 * (from candidates(); a fast stroke makes many dabs per frame, one pass over the whole mesh per frame is enough) */
export function gather(pos, c, r, cand = null, mask = null) {
  const idx = [];
  const w = [];
  const r2 = r * r;
  const [cx, cy, cz] = c;
  for (let k = 0, n = cand ? cand.length : pos.length / 3; k < n; k++) {
    const i = cand ? cand[k] : k;
    if (mask?.[i]) continue;
    const dx = pos[3 * i] - cx;
    if (dx > r || dx < -r) continue;
    const dy = pos[3 * i + 1] - cy;
    if (dy > r || dy < -r) continue;
    const dz = pos[3 * i + 2] - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= r2) continue;
    idx.push(i);
    w.push(fall(Math.sqrt(d2) / r));
  }
  return { idx, w };
}

/** the points inside the box around all these dab centres (+ radius): one pass for a whole frame of dabs */
export function candidates(pos, centres, r) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const [x, y, z] of centres) {
    x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); z0 = Math.min(z0, z - r);
    x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r); z1 = Math.max(z1, z + r);
  }
  const out = [];
  for (let i = 0, n = pos.length / 3; i < n; i++) {
    const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1) out.push(i);
  }
  return Uint32Array.from(out);
}

/** weighted mean position and normal of the gathered points (the brush's plane) */
function plane(pos, nrm, g) {
  const c = [0, 0, 0];
  const n = [0, 0, 0];
  let sum = 0;
  g.idx.forEach((i, k) => {
    const w = g.w[k];
    for (let a = 0; a < 3; a++) { c[a] += pos[3 * i + a] * w; n[a] += nrm[3 * i + a] * w; }
    sum += w;
  });
  if (!sum) return null;
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return { c: c.map((v) => v / sum), n: n.map((v) => v / len) };
}

/** neighbour lists (CSR) from the triangle index, built once per mesh, for Smooth */
export function neighbours(tris, count) {
  const deg = new Uint32Array(count + 1);
  for (let t = 0; t < tris.length; t += 3) {
    for (let k = 0; k < 3; k++) { deg[tris[t + k]] += 2; }
  }
  const start = new Uint32Array(count + 1);
  for (let i = 0; i < count; i++) start[i + 1] = start[i] + deg[i];
  const fill = start.slice(0, count);
  const list = new Uint32Array(start[count]);
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    list[fill[a]++] = b; list[fill[a]++] = c;
    list[fill[b]++] = c; list[fill[b]++] = a;
    list[fill[c]++] = a; list[fill[c]++] = b;
  }
  return { start, list };  // every edge appears twice per side; for an average that does not matter
}

/**
 * One dab. pos/nrm: Float32Array (xyz per point), c: brush centre, r: radius (object space),
 * s: strength 0..1, sub: carve instead of build, nb: neighbours (Smooth), cand: candidates() or null.
 * Returns the indices touched (for the normal update) or null.
 */
export function dab(tool, pos, nrm, c, r, s, sub, nb, cand = null, mask = null) {
  const g = gather(pos, c, r, cand, mask);
  if (!g.idx.length) return null;
  const sign = sub ? -1 : 1;
  const step = r * 0.12 * s;  // how far one dab moves the centre at full strength
  if (tool === 'smooth') { relax(pos, nb, g, Math.min(1, s * 1.2)); return g.idx; }
  const p = plane(pos, nrm, g);
  if (!p) return null;
  const [nx, ny, nz] = p.n;
  g.idx.forEach((i, k) => {
    const w = g.w[k];
    const o = 3 * i;
    if (tool === 'draw') {
      pos[o] += nx * step * w * sign; pos[o + 1] += ny * step * w * sign; pos[o + 2] += nz * step * w * sign;
    } else if (tool === 'inflate') {
      pos[o] += nrm[o] * step * w * sign; pos[o + 1] += nrm[o + 1] * step * w * sign; pos[o + 2] += nrm[o + 2] * step * w * sign;
    } else if (tool === 'clay') {  // fill up to a plane slightly above (or below) the local surface
      const h = r * 0.15 * sign;
      const d = (pos[o] - p.c[0]) * nx + (pos[o + 1] - p.c[1]) * ny + (pos[o + 2] - p.c[2]) * nz;
      const gap = sub ? Math.min(0, h - d) : Math.max(0, h - d);
      const m = gap * Math.min(1, w * 1.6) * s * 0.5;
      pos[o] += nx * m; pos[o + 1] += ny * m; pos[o + 2] += nz * m;
    } else if (tool === 'flatten') {
      const d = (pos[o] - p.c[0]) * nx + (pos[o + 1] - p.c[1]) * ny + (pos[o + 2] - p.c[2]) * nz;
      const m = -d * w * s * 0.5;
      pos[o] += nx * m; pos[o + 1] += ny * m; pos[o + 2] += nz * m;
    } else if (tool === 'pinch' || tool === 'crease') {
      // pull towards the brush centre along the surface (not along the normal)
      let tx = c[0] - pos[o], ty = c[1] - pos[o + 1], tz = c[2] - pos[o + 2];
      const along = tx * nx + ty * ny + tz * nz;
      tx -= nx * along; ty -= ny * along; tz -= nz * along;
      const pull = (tool === 'crease' ? 0.25 : 0.35) * w * s;
      pos[o] += tx * pull; pos[o + 1] += ty * pull; pos[o + 2] += tz * pull;
      if (tool === 'crease') {  // and cut a narrow groove (sharp falloff: w squared)
        const m = -step * w * w * 1.4 * sign;
        pos[o] += nx * m; pos[o + 1] += ny * m; pos[o + 2] += nz * m;
      }
    }
  });
  return g.idx;
}

/** move each gathered point a part of the way to the mean of its neighbours */
export function relax(pos, nb, g, s) {
  const next = new Float32Array(g.idx.length * 3);
  g.idx.forEach((i, k) => {
    const a = nb.start[i], b = nb.start[i + 1];
    if (b === a) { next.set(pos.subarray(3 * i, 3 * i + 3), 3 * k); return; }
    let x = 0, y = 0, z = 0;
    for (let j = a; j < b; j++) { const q = 3 * nb.list[j]; x += pos[q]; y += pos[q + 1]; z += pos[q + 2]; }
    const n = b - a, t = g.w[k] * s;
    next[3 * k] = pos[3 * i] + (x / n - pos[3 * i]) * t;
    next[3 * k + 1] = pos[3 * i + 1] + (y / n - pos[3 * i + 1]) * t;
    next[3 * k + 2] = pos[3 * i + 2] + (z / n - pos[3 * i + 2]) * t;
  });
  g.idx.forEach((i, k) => pos.set(next.subarray(3 * k, 3 * k + 3), 3 * i));
}

/** Move brush: grab = gather() at the stroke start, base = the positions then; delta in object space */
export function moveGrab(pos, grab, base, delta, s) {
  moveGrabs(pos, [{ grab, base, delta }], s);
}

/**
 * Several grabs at once (the brush and its mirror image). Where they overlap (near the mirror plane) a point moves in
 * the weighted mix of both pulls, as far as the stronger of its two weights: the edge stays as soft as a single
 * brush's and a point on the plane goes as far as the mouse, not twice. Setting one after the other would give the
 * overlap the second pull only while its neighbours keep the first: a tear of long triangles along the overlap.
 */
export function moveGrabs(pos, grabs, s) {
  const moves = new Map();  // point -> [base x, y, z, weighted pull x, y, z, weight sum, strongest weight]
  for (const { grab, base, delta } of grabs) {
    grab.idx.forEach((i, k) => {
      let m = moves.get(i);
      if (!m) { m = [base[3 * k], base[3 * k + 1], base[3 * k + 2], 0, 0, 0, 0, 0]; moves.set(i, m); }
      const w = grab.w[k];
      m[3] += delta[0] * w; m[4] += delta[1] * w; m[5] += delta[2] * w;
      m[6] += w;
      m[7] = Math.max(m[7], w);
    });
  }
  for (const [i, m] of moves) {
    const f = m[6] > 0 ? (m[7] * s) / m[6] : 0;  // mixed direction, strongest weight
    pos[3 * i] = m[0] + m[3] * f;
    pos[3 * i + 1] = m[1] + m[4] * f;
    pos[3 * i + 2] = m[2] + m[5] * f;
  }
}
