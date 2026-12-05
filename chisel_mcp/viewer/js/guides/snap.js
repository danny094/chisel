// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- snapping guide points while setting or moving them, two kinds, each with its own switch:
//   points  the cursor comes within a few pixels of another guide point (any shown line, its mirror image, or an
//           earlier point of the line being drawn): the point lands exactly on it, so lines can be joined
//   angles  the piece to a neighbouring point comes close to a multiple of the chosen step (default 90°), in
//           Blender's frame: tilt (0° level, 90° upright) and direction seen from the top (0° = +X) snap apart,
//           so it also works on round forms where two points rarely lie exactly on one axis. Upright, level and the
//           X / Y directions always count, whatever the step.
// A point beats an angle. The snapped piece or point shows in mint and the readout names it. Settings are
// remembered per browser.
import { mirrorX } from '../masks/surface.js';
import { screenOf } from '../masks/pick.js';
import { toBlender, toThree } from '../scene.js';
import { gl } from './state.js';

const KEY = 'chisel-guides-snap';
const DEG = 180 / Math.PI;
const RADIUS = 12;  // screen pixels for point snapping

function load() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { s = {}; }
  if (s === 0 || typeof s !== 'object') s = {};
  gl.opts.snap = s.angles !== false;
  gl.opts.snapPts = s.points !== false;
  gl.opts.snapStep = clampStep(s.step ?? 90);
}
export const clampStep = (v) => Math.min(90, Math.max(1, Number(v) || 90));
export function setSnap(changes) {
  if ('angles' in changes) gl.opts.snap = !!changes.angles;
  if ('points' in changes) gl.opts.snapPts = !!changes.points;
  if ('step' in changes) gl.opts.snapStep = clampStep(changes.step);
  const s = { angles: gl.opts.snap, points: gl.opts.snapPts, step: gl.opts.snapStep };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked */ }
}
load();

// the neighbours of point i of a line (the closing piece counts on a closed line)
export function neighbours(g, i) {
  const n = g.pts.length;
  const out = [];
  if (i > 0) out.push(g.pts[i - 1].p);
  else if (g.closed && n > 2) out.push(g.pts[n - 1].p);
  if (i < n - 1) out.push(g.pts[i + 1].p);
  else if (g.closed && n > 2) out.push(g.pts[0].p);
  return out;
}

// ---- points: the nearest guide point on screen; skip = { g, i } the point being moved, or { draft: true }
function snapToPoint(e, skip) {
  let best = null; let bd = RADIUS;
  const take = (p, label) => {
    const [x, y, z] = screenOf(p);
    if (z > 1) return;
    const d = Math.hypot(x - e.clientX, y - e.clientY);
    if (d < bd) { bd = d; best = { p: p.clone(), label }; }
  };
  for (const g of gl.list) {
    if (gl.off.has(g.id)) continue;
    g.pts.forEach((q, i) => {
      if (skip?.g?.pts[skip.i]?.p === q.p) return;  // includes the other ends of this junction
      take(q.p, `Punkt ${i + 1} von „${g.name}“`);
      if (g.mirror && !(skip?.g === g && skip.i === i)) take(mirrorX(q.p), `Punkt ${i + 1} von „${g.name}“ gespiegelt`);
    });
  }
  const d = gl.draft?.pts;
  if (skip?.draft && d) d.slice(0, -1).forEach((q, i) => take(q.p, `Punkt ${i + 1}`));
  return best;
}

// ---- angles: p near a clean tilt / direction from anchor a: the snapped point (same length), else null
function nearest(v, step, extra, tol) {
  let best = null;
  for (const k of [Math.round(v / step) * step, ...extra]) {
    const e = Math.abs(v - k);
    if (e < tol && (best === null || e < Math.abs(v - best))) best = k;
  }
  return best;
}
const norm = (d) => ((Math.round(d) % 360) + 360) % 360;

function snapOne(a, p) {
  const step = gl.opts.snapStep;
  const tol = Math.min(3, step / 4);
  const A = toBlender(a); const P = toBlender(p);
  const [x, y, z] = [P[0] - A[0], P[1] - A[1], P[2] - A[2]];
  const flat = Math.hypot(x, y); const len = Math.hypot(flat, z);
  if (len < 1e-6) return null;
  const tilt = Math.atan2(z, flat) * DEG;
  const t = nearest(tilt, step, [0, 90, -90], tol);
  if (t !== null && Math.abs(t) === 90) return { p: toThree([A[0], A[1], A[2] + Math.sign(t) * len]), err: Math.abs(tilt - t), label: 'senkrecht (Z)' };
  const dir = flat > 1e-9 ? Math.atan2(y, x) * DEG : null;
  const d = dir === null ? null : nearest(dir, step, [-180, -90, 0, 90, 180], tol);
  if (t === null && d === null) return null;
  const T = (t ?? tilt) / DEG; const D = (d ?? dir ?? 0) / DEG;
  const out = toThree([A[0] + len * Math.cos(T) * Math.cos(D), A[1] + len * Math.cos(T) * Math.sin(D), A[2] + len * Math.sin(T)]);
  const err = Math.max(t === null ? 0 : Math.abs(tilt - t), d === null ? 0 : Math.abs(dir - d));
  let label;
  if (t === 0 && d !== null && d % 90 === 0) label = `waagerecht (${d % 180 === 0 ? 'X' : 'Y'})`;
  else label = [t === null ? null : t === 0 ? 'waagerecht' : `Neigung ${t}°`, d === null ? null : `Richtung ${norm(d)}°`].filter(Boolean).join(', ');
  return { p: out, err, label };
}

// p (may be null: the cursor is beside the model) set or moved with the mouse event e: the snapped point, kept in
// gl.snap for the mint highlight and the readout. No snap (or switched off): p itself, gl.snap cleared.
export function snapPoint(p, anchors, e, skip) {
  gl.snap = null;
  const hit = e && gl.opts.snapPts ? snapToPoint(e, skip) : null;
  if (hit) {
    gl.snap = { b: hit.p, point: true, label: hit.label };
    return hit.p;
  }
  if (!gl.opts.snap || !p) return p;
  let best = null;
  for (const a of anchors) {
    const s = snapOne(a, p);
    if (s && (!best || s.err < best.err)) best = { ...s, a };
  }
  if (!best) return p;
  gl.snap = { a: best.a, b: best.p, label: best.label };
  return best.p;
}

export const snapLabel = () => (gl.snap ? (gl.snap.point ? `auf ${gl.snap.label}` : gl.snap.label) : '');
