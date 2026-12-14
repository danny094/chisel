// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the mouse for guide lines, like the pen in Illustrator: a click sets a corner point on the surface, dragging
// while setting makes it a smooth (curved) point, Shift keeps the piece on the angle grid on screen (properties),
// X / Y / Z lock the next piece onto a world axis (like Blender), a click on the start point closes the line.
// Without a line in progress a click on a point chooses it (G then moves it, see grab.js), dragging moves it on the
// surface, Ctrl+click starts a new line there, a right click removes it. A capture listener on the viewport runs
// before the orbit controls; empty space still turns the view.
import { hooks } from '../core.js';
import { screenOf } from '../masks/pick.js';
import { surfaceHit } from '../masks/surface.js';
import { controls, renderer, vp } from '../scene.js';
import { drawGuides, drawPreview } from './draw.js';
import { grab } from './grab.js';
import { emit, gl, removePoint, saveGuide } from './state.js';
import { onAxisLine } from './angles.js';
import { editActive, guidesActive, near, pickLine, pickPoint } from './pick.js';
import { neighbours, snapPoint } from './snap.js';
import { finishDraft, guideStatus, showAngle, updateGuideBar } from './tool.js';
import { netFor } from './strippanel.js';

export { guidesActive };

// the surface point under the cursor; an axis lock gives the point on that axis line (it may float), with Shift
// the piece from the last point snaps to the angle grid on screen
function placeAt(e) {
  const last = gl.draft?.pts.at(-1);
  gl.snap = null;
  if (gl.axis && last) return onAxisLine(e, last.p, gl.axis);
  if (!e.shiftKey || !last) return snapPoint(surfaceHit(e)?.p || null, last ? [last.p] : [], e, { draft: true });  // onto a point or a clean angle
  const [x0, y0] = screenOf(last.p);
  const dx = e.clientX - x0; const dy = e.clientY - y0;
  const step = (gl.step || 45) * Math.PI / 180;
  const a = Math.round(Math.atan2(dy, dx) / step) * step;
  const len = dx * Math.cos(a) + dy * Math.sin(a);
  return surfaceHit({ clientX: x0 + Math.cos(a) * len, clientY: y0 + Math.sin(a) * len })?.p || null;
}

function take(e) {
  e.preventDefault();
  e.stopImmediatePropagation();
  controls.enabled = false;
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* lost */ }
}

let eatMenu = false;
(hooks.webglPause ||= []).push(() => {
  const d = gl.drag;
  gl.drag = null;
  gl.hover = gl.snap = null;
  eatMenu = false;
  if (d) controls.enabled = true;
  if (d?.kind === 'move') {
    d.g.pts[d.i].p.copy(d.original);
    drawGuides();
  }
  drawPreview();
});
vp.addEventListener('pointerdown', (e) => {
  if (e.target !== renderer.domElement || !editActive() || grab.on) return;  // a running G handles its own clicks
  if (e.button === 2) {
    const hit = !gl.draft && pickPoint(e);
    if (!hit) return;
    eatMenu = true;
    e.stopImmediatePropagation();
    gl.sel = hit.g.id;
    if (!removePoint(hit.g, hit.i)) guideStatus('Weniger Punkte geht nicht. Entf löscht die ganze Linie.', true);
    return;
  }
  if (e.button !== 0) return;
  const hit = !gl.draft && pickPoint(e);
  if (hit && !(e.ctrlKey || e.metaKey)) {  // choose the point; dragging moves it on the surface
    take(e);
    gl.sel = hit.g.id;
    gl.selPt = { gid: hit.g.id, i: hit.i };
    gl.drag = { kind: 'move', g: hit.g, i: hit.i, original: hit.g.pts[hit.i].p.clone(), moved: false, x: e.clientX, y: e.clientY };
    emit();
    return;
  }
  const line = !gl.draft && !hit && !(gl.on && (e.ctrlKey || e.metaKey)) ? pickLine(e) : null;
  if (line) {  // a click on a line selects it (its points can then be taken, also with the tool off)
    take(e);
    gl.sel = line.id;
    gl.selPt = null;
    gl.drag = { kind: 'none' };
    emit();
    return;
  }
  if (!gl.on) return;  // tool off: everything else is the normal view
  if (gl.draft && gl.draft.pts.length >= 3 && near(gl.draft.pts[0].p, e, 13)) { take(e); gl.drag = { kind: 'none' }; finishDraft(true); return; }
  const p = hit ? hit.g.pts[hit.i].p.clone() : placeAt(e);  // Ctrl+click on a point: the new line starts exactly there
  if (!p) {  // beside the model: the view turns as usual
    if (gl.draft) guideStatus('Kein Treffer auf dem Modell: dort setzt der Klick keinen Punkt.', true);
    return;
  }
  take(e);
  if (!gl.draft) {
    const endpoint = hit && !hit.g.closed && (hit.i === 0 || hit.i === hit.g.pts.length - 1);
    gl.draft = { pts: [], anchor: endpoint ? { guide: hit.g.id, index: hit.i, position: hit.g.points[hit.i].p.slice() } : null };
    gl.sel = null; gl.selPt = null; drawGuides();
  }
  gl.draft.pts.push({ p, smooth: false });
  gl.axis = null;  // an axis lock holds for one piece, like in Blender
  gl.drag = { kind: 'new', x: e.clientX, y: e.clientY };
  drawPreview();
  updateGuideBar();
}, true);

vp.addEventListener('pointermove', (e) => {
  gl.mouse = { clientX: e.clientX, clientY: e.clientY };
  if (!editActive() || grab.on) return;
  const d = gl.drag;
  if (d?.kind === 'move') {
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;  // a plain click only chooses the point
    const p = snapPoint(surfaceHit(e)?.p || null, neighbours(d.g, d.i), e, { g: d.g, i: d.i });  // onto a point or a clean angle
    if (!p) return;
    d.g.pts[d.i].p.copy(p);
    d.moved = true;
    drawGuides();
    return;
  }
  if (d?.kind === 'new') {  // dragging while setting: this point becomes smooth
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 && !gl.draft.pts.at(-1).smooth) {
      gl.draft.pts.at(-1).smooth = true;
      drawPreview();
    }
    return;
  }
  if (gl.draft && guidesActive()) { gl.hover = placeAt(e); drawPreview(); showAngle(); }
});

window.addEventListener('pointerup', () => {
  const d = gl.drag;
  if (!d) return;
  gl.drag = null;
  controls.enabled = true;
  if (d.kind === 'move' && gl.snap) { gl.snap = null; drawGuides(); }
  if (d.kind === 'move' && d.moved) saveGuide(d.g);
});

vp.addEventListener('contextmenu', (e) => {  // a right click that removed a point must not open the Origin menu
  if (!eatMenu) return;
  eatMenu = false;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

// ---- double click on a set line: a new point there, like Illustrator's pen on a path. It lands on the nearest grid
// line of the net preview that meets the line (so the grid stays clean and the point grabs exactly that grid line),
// else where the line was clicked; it is smooth if the piece it splits is round.
function lineSpot(e, radius = 8) {
  let best = null; let bd = radius;
  for (const g of gl.list) {
    if (gl.off.has(g.id) || g.locked || !g.path?.pieces) continue;
    const sc = g.path.map(screenOf);
    for (let k = 0; k < sc.length - 1; k++) {
      const [ax, ay, az] = sc[k]; const [bx, by, bz] = sc[k + 1];
      if (az > 1 || bz > 1) continue;
      const dx = bx - ax; const dy = by - ay;
      const u = Math.max(0, Math.min(1, ((e.clientX - ax) * dx + (e.clientY - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + u * dx - e.clientX, ay + u * dy - e.clientY);
      if (d < bd) { bd = d; best = { g, k, p: g.path[k].clone().lerp(g.path[k + 1], u) }; }
    }
  }
  return best;
}
function gridSpot(g, p) {  // the net preview's point on the line nearest to p, if one is close
  const net = g.id === gl.sel ? netFor(g) : null;
  if (!net) return null;
  const path = g.path;
  const step = net.faces.length ? net.v[net.faces[0][0]].distanceTo(net.v[net.faces[0][1]]) : 0;
  const onLine = (q) => {  // distance from q to the dense line
    let m = Infinity;
    for (let k = 0; k + 1 < path.length; k++) {
      const a = path[k]; const ab = path[k + 1].clone().sub(a);
      const t = Math.max(0, Math.min(1, q.clone().sub(a).dot(ab) / (ab.lengthSq() || 1)));
      m = Math.min(m, a.clone().addScaledVector(ab, t).distanceTo(q));
    }
    return m;
  };
  let best = null; let bd = Math.max(step * 0.6, 1e-4);
  for (const q of net.v) {
    const d = q.distanceTo(p);
    if (d < bd && onLine(q) < Math.max(step * 0.5, 0.004)) { bd = d; best = q; }
  }
  return best ? best.clone() : null;
}
vp.addEventListener('dblclick', (e) => {
  if (e.target !== renderer.domElement || !editActive() || grab.on || gl.draft) return;
  if (pickPoint(e)) return;  // on a point: nothing to insert
  const hit = lineSpot(e);
  if (!hit) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const { g, k } = hit;
  const pieces = g.path.pieces;
  let i = 0;
  for (let n = 0; n < pieces.length; n++) if (pieces[n] <= k) i = n;
  const n = g.pts.length;
  const a = g.pts[i]; const b = g.pts[(i + 1) % n];
  const surf = surfaceHit(e)?.p || hit.p;
  const p = gridSpot(g, surf) || surf;
  g.pts.splice(i + 1, 0, { p, smooth: !!(a.smooth || b.smooth) });
  gl.sel = g.id;
  gl.selPt = { gid: g.id, i: i + 1 };
  saveGuide(g, null, i + 1);
  drawGuides();
  emit();
  guideStatus(`Punkt ${i + 2} eingefügt. Ziehen verschiebt ihn, Rechtsklick entfernt ihn.`);
}, true);
