// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- angles of guide line pieces, in Blender's frame (Z up, front = -Y) so the numbers match Blender:
// "Neigung" = angle to the ground plane (0° level, 90° straight up), "Richtung" = direction seen from the top
// (0° along +X, 90° along +Y). Setting an angle keeps the first point and the length and moves the second.
import { rayFrom } from '../masks/surface.js';
import { raycaster } from '../notes.js';
import { toBlender, toThree } from '../scene.js';

const DEG = 180 / Math.PI;
const round1 = (v) => Math.round(v * 10) / 10;

export function pieceAngles(a, b) {  // a, b: viewer points
  const [ax, ay, az] = toBlender(a); const [bx, by, bz] = toBlender(b);
  const dx = bx - ax; const dy = by - ay; const dz = bz - az;
  const flat = Math.hypot(dx, dy);
  return {
    tilt: round1(Math.atan2(dz, flat) * DEG),
    dir: flat < 1e-6 ? null : round1(((Math.atan2(dy, dx) * DEG) + 360) % 360),
    len: Math.hypot(dx, dy, dz),
  };
}

// the second point for a piece of the same length with the given tilt / direction (degrees, Blender frame)
export function withAngles(a, b, tilt, dir) {
  const cur = pieceAngles(a, b);
  const t = (tilt ?? cur.tilt) / DEG;
  const d = (dir ?? cur.dir ?? 0) / DEG;
  const [ax, ay, az] = toBlender(a);
  return toThree([ax + cur.len * Math.cos(t) * Math.cos(d), ay + cur.len * Math.cos(t) * Math.sin(d), az + cur.len * Math.sin(t)]);
}

// along a world axis from a: the second point keeps the length, on the side where it already was
export const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
export function alongAxis(a, b, axis) {
  const [ax, ay, az] = toBlender(a); const [bx, by, bz] = toBlender(b);
  const v = [bx - ax, by - ay, bz - az];
  const len = Math.hypot(...v);
  const k = AXES[axis].findIndex((c) => c === 1);
  const sign = v[k] < 0 ? -1 : 1;
  const out = [ax, ay, az];
  out[k] += sign * len;
  return toThree(out);
}

// while drawing with an axis lock: the point on the axis line through `from` that is closest to the mouse ray
export function onAxisLine(e, from, axis) {
  rayFrom(e);
  const dir = toThree(AXES[axis]).normalize();
  const r = raycaster.ray;
  const w0 = from.clone().sub(r.origin);
  const b = dir.dot(r.direction); const d = dir.dot(w0); const e2 = r.direction.dot(w0);
  const den = 1 - b * b;
  if (Math.abs(den) < 1e-6) return null;  // looking straight along the axis
  const s = (b * e2 - d) / den;
  return from.clone().addScaledVector(dir, s);
}

export const fmtDeg = (v) => (v == null ? '–' : `${v.toFixed(1)}°`);
