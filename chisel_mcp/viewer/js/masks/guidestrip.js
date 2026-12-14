// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- a strip of quads along a guide line (like RetopoFlow's "Strokes"): the line is cut into even pieces (an edge
// length in mm, or a fixed count), and at every cut the strip reaches out sideways on the model, half its width to
// each side (or all of it to one side), split into rows across. The points lie on the model; a closed line gives a
// closed band. The result is an ordinary mask: everything else (G, E, knife, bevel) works on it afterwards.
import * as THREE from 'three';
import { pathOf } from '../guides/draw.js';
import { faceNewell } from './draw.js';
import { mirrorX, modelSnap, onMiddle, surfSnap } from './surface.js';
import { mk } from '../scene.js';

// width and edge length in metres; side: 'both' (the line in the middle), 'left' or 'right' (seen along the line)
export const strip = { width: 0.02, len: 0.008, byCount: false, count: 12, across: 2, side: 'both' };

// the line cut into n even pieces (n + 1 points; a closed line: n points)
function stations(path, closed, n) {
  const pts = closed ? [...path, path[0]] : path;
  const seg = []; let total = 0;
  for (let k = 0; k + 1 < pts.length; k++) { const l = pts[k].distanceTo(pts[k + 1]); seg.push(l); total += l; }
  const out = []; let k = 0; let walked = 0;
  const count = closed ? n : n + 1;
  for (let i = 0; i < count; i++) {
    const want = (total * i) / n;
    while (k < seg.length - 1 && walked + seg[k] < want) { walked += seg[k]; k++; }
    out.push(pts[k].clone().lerp(pts[k + 1], seg[k] ? Math.min(1, (want - walked) / seg[k]) : 0));
  }
  return { out, total };
}

export const lengthOf = (g) => {
  const path = pathOf(g.pts, g.closed, g.mode);
  return stations(path, g.closed, 1).total;
};

/**
 * The strip for guide line g: { v: [Vector3], faces: [[a,b,c,d]], rows, cols, n } or null.
 * cols = points across (o.across + 1), rows = cuts along the line.
 */
export function stripFor(g, o = strip) {
  if (!g || g.pts.length < 2) return null;
  const path = pathOf(g.pts, g.closed, g.mode);
  if (path.length < 2) return null;
  const total = stations(path, g.closed, 1).total;
  if (!(total > 1e-6)) return null;
  const n = Math.max(g.closed ? 3 : 1, Math.min(400, o.byCount ? Math.round(o.count) : Math.round(total / Math.max(o.len, 1e-4))));
  const { out: S } = stations(path, g.closed, n);
  const rows = S.length;
  const at = (i) => S[g.closed ? (i + rows) % rows : Math.max(0, Math.min(rows - 1, i))];
  // sideways at every cut: model normal × direction of the line, smoothed along the line (scans are bumpy)
  // the normal from a few spots around the cut (one face of a scan can point anywhere), turned to agree with the
  // first one so the strip does not flip to the other side where the scan has a crease
  const reach = total / n / 2;
  const nrms = S.map((p, i) => {
    const t = at(i + 1).clone().sub(at(i - 1)).normalize();
    const q = new THREE.Vector3();
    for (const d of [-1, -0.5, 0, 0.5, 1]) { const x = modelSnap(p.clone().addScaledVector(t, d * reach)).n; if (x) q.add(x); }
    return { t, n: q.lengthSq() > 1e-12 ? q.normalize() : new THREE.Vector3(0, 1, 0) };
  });
  let side = nrms.map(({ t, n: nrm }) => {
    const s = new THREE.Vector3().crossVectors(nrm, t);
    return s.lengthSq() > 1e-12 ? s.normalize() : new THREE.Vector3(1, 0, 0);
  });
  for (let i = 1; i < side.length; i++) if (side[i].dot(side[i - 1]) < 0) side[i].negate();
  for (let it = 0; it < 3; it++) {
    side = side.map((s, i) => {
      const a = side[g.closed ? (i - 1 + rows) % rows : Math.max(0, i - 1)];
      const b = side[g.closed ? (i + 1) % rows : Math.min(rows - 1, i + 1)];
      const m = s.clone().multiplyScalar(2).add(a).add(b);
      return m.lengthSq() > 1e-12 ? m.normalize() : s;
    });
  }
  const A = Math.max(1, Math.min(32, Math.round(o.across)));
  const w = Math.max(0, o.width);
  const offs = [...Array(A + 1).keys()].map((j) => (o.side === 'left' ? 0 : o.side === 'right' ? -w : -w / 2) + (w * j) / A);
  const v = [];
  S.forEach((p, i) => offs.forEach((d) => v.push(surfSnap(p.clone().addScaledVector(side[i], d)).p)));
  const id = (i, j) => (i % rows) * (A + 1) + j;
  const faces = [];
  const segs = g.closed ? rows : rows - 1;
  for (let i = 0; i < segs; i++) for (let j = 0; j < A; j++) faces.push([id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)]);
  // face the model's outside: compare with the model normal under the strip's middle
  const tmp = { v };
  const f0 = faces[Math.floor(faces.length / 2)];
  const c = f0.reduce((s, k) => s.add(v[k]), new THREE.Vector3()).multiplyScalar(0.25);
  const nm = modelSnap(c).n;
  const flip = nm && faceNewell(tmp, f0).dot(nm) < 0;
  return { v, faces: flip ? faces.map((f) => f.slice().reverse()) : faces, rows, cols: A + 1, n };
}

export const oneSide = (pts) => pts.every((p) => p.x > 1e-4) || pts.every((p) => p.x < -1e-4);

/** the strip and, for a mirrored line on one side, its mirror image: { v, faces, mir } (mir pairs the two halves) */
export function stripWithMirror(g, o = strip, mirror = g.mirror) {
  return withMirrorCopy(stripFor(g, o), mirror);
}

/** a net { v, faces } plus, when wanted and on one side, its mirror image: { ...net, v, faces, mir, mirrored } */
export function withMirrorCopy(s, mirror) {
  if (!s) return null;
  const v = s.v.slice(); const faces = s.faces.slice(); const mir = v.map((_, i) => i);
  let mirrored = false;
  // points on the middle line (within a third of an edge, at least the surface's middle tolerance) belong to both
  // halves, like Blender's Mirror with Clipping: they go exactly onto X = 0 and the mirror image shares them
  let edge = 0; let ne = 0;
  for (const f of s.faces) f.forEach((a, k) => { edge += s.v[a].distanceTo(s.v[f[(k + 1) % f.length]]); ne++; });
  const tol = Math.max(mk.surface?.mid || 0, ne ? (edge / ne) * 0.3 : 0);
  // only border points: an inner point that happens to lie near the middle stays a point of its own side (pulled
  // onto the middle it made two faces lie on each other there)
  const rim = new Map();
  for (const f of s.faces) f.forEach((x, k) => { const y = f[(k + 1) % f.length]; const key = x < y ? `${x},${y}` : `${y},${x}`; rim.set(key, (rim.get(key) || 0) + 1); });
  const onRim = new Set([...rim].filter(([, c]) => c === 1).flatMap(([key]) => key.split(',').map(Number)));
  const mid = s.v.map((p, i) => onRim.has(i) && Math.abs(p.x) < tol);
  const off = s.v.filter((_, i) => !mid[i]);
  if (mirror && off.length && oneSide(off)) {
    mid.forEach((m, i) => { if (m) v[i] = onMiddle(v[i]); });
    const to = s.v.map((p, i) => {
      if (mid[i]) return i;
      v.push(surfSnap(mirrorX(p)).p); const k = v.length - 1;
      mir.push(i); mir[i] = k; return k;
    });
    faces.push(...s.faces.map((f) => f.map((i) => to[i]).reverse()));
    mirrored = true;
  }
  return { ...s, v, faces, mir, mirrored };
}
