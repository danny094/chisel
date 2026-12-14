// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- drawing the guide lines: a curve through the points (smooth points round it off, corners stay sharp),
// resting on the high spots of the form in "surface" mode (rest.js) or straight through space in "free" mode, mirrored across X = 0 when
// wanted. Rebuilt only when something changes; the cursor preview is its own small object.
import * as THREE from 'three';
import { hooks, ui } from '../core.js';
import { dotMaterial } from '../masks/dots.js';
import { ensureSurface, mirrorX } from '../masks/surface.js';
import { restOnTop } from './rest.js';
import { gl, guideById, onGuides } from './state.js';

const SEL = 0xffffff;
const MINT = 0x7de3c2;

// the line as dense points: smooth segments follow a centripetal Catmull-Rom curve through all points
export function pathOf(pts, closed, mode) {
  const n = pts.length;
  if (n < 2) return pts.map((q) => q.p.clone());
  const s = ensureSurface();
  const step = (s?.r || 1) * 0.012;
  const curve = pts.some((q) => q.smooth) ? new THREE.CatmullRomCurve3(pts.map((q) => q.p), closed, 'centripetal') : null;
  const segs = closed ? n : n - 1;
  const out = [];
  out.pieces = [];  // where piece i (point i to point i + 1) starts in the dense path (double click inserts there)
  for (let i = 0; i < segs; i++) {
    out.pieces.push(Math.max(0, out.length - 1));
    const a = pts[i]; const b = pts[(i + 1) % n];
    const round = curve && (a.smooth || b.smooth);
    const k = Math.max(2, Math.min(48, Math.ceil(a.p.distanceTo(b.p) / step)));
    const piece = [];
    for (let j = 0; j <= k; j++) {
      const t = j / k;
      piece.push(round ? curve.getPoint((i + t) / segs) : a.p.clone().lerp(b.p, t));
    }
    // on the surface: rest on its high spots like a ruler; free: straight through space
    const laid = mode === 'surface' && s ? restOnTop(piece) : piece;
    out.push(...(i ? laid.slice(1) : laid));
  }
  return out;
}

function line(points, color, opacity, depthTest = true) {
  const g = new THREE.BufferGeometry().setFromPoints(points);
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest, depthWrite: false }));
  l.renderOrder = depthTest ? 10 : 9;
  return l;
}
function dots(points, color, size) {
  const p = new THREE.Points(new THREE.BufferGeometry().setFromPoints(points), dotMaterial(color, size));
  p.renderOrder = 11;
  return p;
}
function clear(group) {
  for (const o of [...group.children]) {
    o.geometry?.dispose();
    o.material?.dispose();
    group.remove(o);
  }
}

const lines = new THREE.Group();
const preview = new THREE.Group();
gl.group.add(lines, preview);

export function drawGuides() {
  clear(lines);
  if (ui.mode !== 'full') return;
  for (const g of gl.list) {
    if (gl.off.has(g.id)) continue;
    const sel = g.id === gl.sel;
    const path = pathOf(g.pts, g.closed, g.mode);
    g.path = path;  // for picking the line with the mouse (pick.js)
    lines.add(line(path, g.color, sel ? 1 : 0.75));
    lines.add(line(path, g.color, 0.22, false));  // faint where the form hides it: the line reads as one piece
    if (g.mirror) lines.add(line(path.map(mirrorX), g.color, 0.4));
    if ((gl.on || sel) && !g.locked) lines.add(dots(g.pts.map((q) => q.p), sel ? SEL : g.color, sel ? 9 : 7));
    const n = g.pts.length;
    if (sel && gl.selPt?.gid === g.id && g.pts[gl.selPt.i]) lines.add(dots([g.pts[gl.selPt.i].p], 0x7de3c2, 13));  // the chosen point
    if (sel && gl.hiSeg != null && (gl.hiSeg < n - 1 || (g.closed && gl.hiSeg === n - 1))) {  // the piece pointed at in the properties shows white
      lines.add(line(pathOf([g.pts[gl.hiSeg], g.pts[(gl.hiSeg + 1) % n]], false, g.mode), SEL, 1));
    }
  }
  drawPreview();
}

// the line being drawn plus a thin piece to the cursor
export function drawPreview() {
  clear(preview);
  if (gl.snap?.a) preview.add(line([gl.snap.a, gl.snap.b], MINT, 1, false));  // the piece sits on a clean angle (snap.js)
  if (gl.snap?.point) preview.add(dots([gl.snap.b], MINT, 16));  // the point lands exactly on another point
  const d = gl.draft;
  if (!gl.on || !d || !d.pts.length) return;
  const pts = gl.hover ? [...d.pts, { p: gl.hover, smooth: false }] : d.pts;
  const c = gl.opts.color;
  if (pts.length > 1) preview.add(line(pathOf(pts, false, gl.opts.mode), c, 0.95));
  if (gl.opts.mirror && pts.length > 1) preview.add(line(pathOf(pts, false, gl.opts.mode).map(mirrorX), c, 0.4));
  preview.add(dots(d.pts.map((q) => q.p), c, 9));
  if (d.pts.length >= 3) preview.add(dots([d.pts[0].p], 0x7de3c2, 13));  // the start point closes the line
}

export const selected = () => guideById(gl.sel);
onGuides(drawGuides);
(hooks.modelLoaded ||= []).push(drawGuides);  // a new surface: lay the lines onto it again
