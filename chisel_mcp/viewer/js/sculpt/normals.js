// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- surface directions (normals) only where the brush moved points. The whole mesh once at load; during a stroke
// only the triangles around the moved points and the points of those triangles (164 k points: ~1 ms instead of
// ~40 ms per frame). Same result as three.js computeVertexNormals: area-weighted face normals, summed per point.
// Pure arrays, no three.js.

/** point -> its triangles (CSR: tris of point i are list[start[i] .. start[i+1]]) */
export function vertexTris(tris, count) {
  const start = new Uint32Array(count + 1);
  for (let k = 0; k < tris.length; k++) start[tris[k] + 1]++;
  for (let i = 0; i < count; i++) start[i + 1] += start[i];
  const fill = start.slice(0, count);
  const list = new Uint32Array(tris.length);
  for (let k = 0; k < tris.length; k++) list[fill[tris[k]]++] = (k / 3) | 0;
  return { start, list };
}

/** a set of indices without duplicates, cleared in O(1) */
export class Marks {
  constructor(n) { this.stamp = new Uint32Array(n); this.id = 1; this.list = []; }
  add(i) { if (this.stamp[i] !== this.id) { this.stamp[i] = this.id; this.list.push(i); } }
  clear() { this.list.length = 0; if (++this.id === 0xffffffff) { this.stamp.fill(0); this.id = 1; } }
}

/** area-weighted normal of triangle t into face[3t..] (unnormalised cross product) */
function faceNormal(pos, tris, face, t) {
  const a = 3 * tris[3 * t], b = 3 * tris[3 * t + 1], c = 3 * tris[3 * t + 2];
  const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
  const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
  face[3 * t] = uy * vz - uz * vy;
  face[3 * t + 1] = uz * vx - ux * vz;
  face[3 * t + 2] = ux * vy - uy * vx;
}

function vertexNormal(nrm, face, vt, i) {
  let x = 0, y = 0, z = 0;
  for (let j = vt.start[i]; j < vt.start[i + 1]; j++) {
    const f = 3 * vt.list[j];
    x += face[f]; y += face[f + 1]; z += face[f + 2];
  }
  const len = Math.hypot(x, y, z) || 1;
  nrm[3 * i] = x / len; nrm[3 * i + 1] = y / len; nrm[3 * i + 2] = z / len;
}

/** everything: face normals of all triangles, normals of all points */
export function allNormals(pos, tris, face, nrm, vt) {
  for (let t = 0, n = tris.length / 3; t < n; t++) faceNormal(pos, tris, face, t);
  for (let i = 0, n = pos.length / 3; i < n; i++) vertexNormal(nrm, face, vt, i);
}

/** only around the moved points; tm / vm are Marks for triangles / points. Returns [lowest, highest] point touched */
export function localNormals(pos, tris, face, nrm, vt, moved, tm, vm) {
  tm.clear();
  vm.clear();
  for (const i of moved) for (let j = vt.start[i]; j < vt.start[i + 1]; j++) tm.add(vt.list[j]);
  for (const t of tm.list) {
    faceNormal(pos, tris, face, t);
    vm.add(tris[3 * t]); vm.add(tris[3 * t + 1]); vm.add(tris[3 * t + 2]);
  }
  let lo = Infinity, hi = -1;
  for (const i of vm.list) {
    vertexNormal(nrm, face, vt, i);
    if (i < lo) lo = i;
    if (i > hi) hi = i;
  }
  return [lo, hi];
}
