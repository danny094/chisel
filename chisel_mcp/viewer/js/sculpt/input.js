// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- mouse on the sculpt mesh. Like ZBrush: left drag on the model sculpts, left drag beside it turns the view;
// Alt carves instead of building, Shift smooths. The brush size is in screen pixels; the ring lies on the form (ring.js).
import * as THREE from 'three';
import { hooks } from '../core.js';
import { camera, renderer, vp } from '../scene.js';
import { paintProtection } from './brushmask.js';
import { candidates, dab, gather, moveGrabs } from './brushes.js';
import { refresh, sm, touch } from './mesh.js';
import { hideRing as hide3d, placeRing } from './ring.js';
import { th } from './threads.js';
import { sc, pushUndo, sculptStatus } from './state.js';

const ray = new THREE.Raycaster();
ray.firstHitOnly = true;
const ndc = new THREE.Vector2();

function hitAt(e) {
  if (!sm.mesh) return null;
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObject(sm.mesh, false)[0];
  return hit || null;
}

/** brush radius in world units: screen pixels at the depth of the hit */
function worldRadius(hit) {
  const h = renderer.domElement.clientHeight || 1;
  return (sc.radius * 2 * hit.distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / h;
}

/** brush radius in object space */
function localRadius(hit) {
  const world = worldRadius(hit);
  const scale = new THREE.Vector3().setFromMatrixScale(sm.mesh.matrixWorld);
  return world / (((scale.x + scale.y + scale.z) / 3) || 1);
}

const toLocal = (p) => sm.mesh.worldToLocal(p.clone()).toArray();
const toolFor = (e) => (e.shiftKey ? 'smooth' : sc.tool);

const mirrored = (c) => [-c[0], c[1], c[2]];

/** a frame's dabs: centres in object space, the points around them looked up once */
function dabsAt(centres, r, e) {
  const tool = toolFor(e);
  const sub = sc.sub !== e.altKey;
  const all = sc.mirror ? [...centres, ...centres.map(mirrored)] : centres;
  const cand = candidates(sm.pos, all, r * 1.05);
  if (stroke.paint) {
    for (const c of all) {
      const {idx}=gather(sm.pos,c,r,cand), value=e.altKey ? 0 : 1;
      if (!idx.some(i=>(sm.mask?.bits[i] || 0)!==value)) continue;
      if (!stroke.recorded) { pushUndo(true); stroke.recorded=true; }
      paintProtection(sm,idx,value);
    }
    return;
  }
  const mask=sm.mask?.bits;
  for (const c of all) {
    if (!stroke.started && mask && !gather(sm.pos,c,r,cand,mask).idx.length) continue;
    beginChange();
    touch(dab(tool, sm.pos, sm.nrm, c, r, sc.strength, sub, sm.nb, cand,mask));
  }
  if (!stroke.started) return;
  refresh('local');
}

let stroke = null;
function beginChange() {
  if (stroke.started) return;
  stroke.started=true;
  pushUndo();
  sc.dirty=true;
}
let frameQueued = false;

vp.addEventListener('pointerdown', (e) => {
  if (!sc.on || e.button !== 0 || e.target !== renderer.domElement || sc.busy) return;
  if (sc.ballMode || th.on || sc.strandMode || e.ctrlKey || e.metaKey) return;  // ball.js / threadtool.js / parts.js
  const hit = hitAt(e);
  if (!hit) return;  // beside the model: the view turns as usual
  e.preventDefault();
  e.stopImmediatePropagation();
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
  const local = toLocal(hit.point);
  const r = localRadius(hit);
  stroke = { r, last: local, spacing: r * 0.15, paint:sm.paintMask, tool:sm.paintMask ? 'mask' : toolFor(e) };
  if (stroke.tool === 'move') {
    stroke.grab = gather(sm.pos, local, r,null,sm.mask?.bits);
    stroke.base = Float32Array.from(stroke.grab.idx.flatMap((i) => [sm.pos[3 * i], sm.pos[3 * i + 1], sm.pos[3 * i + 2]]));
    if (sc.mirror) {
      stroke.mgrab = gather(sm.pos, [-local[0], local[1], local[2]], r,null,sm.mask?.bits);
      stroke.mbase = Float32Array.from(stroke.mgrab.idx.flatMap((i) => [sm.pos[3 * i], sm.pos[3 * i + 1], sm.pos[3 * i + 2]]));
    }
    // drag on the plane through the hit, facing the camera
    stroke.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), hit.point);
    stroke.start = hit.point.clone();
  } else {
    dabsAt([local], r, e);
  }
}, true);

function moveStroke(e) {
  if (stroke.tool === 'move') {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const p = ray.ray.intersectPlane(stroke.plane, new THREE.Vector3());
    if (!p) return;
    const a = toLocal(stroke.start);
    const b = toLocal(p);
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const grabs = [{ grab: stroke.grab, base: stroke.base, delta: d }];
    if (stroke.mgrab) grabs.push({ grab: stroke.mgrab, base: stroke.mbase, delta: [-d[0], d[1], d[2]] });
    if (!grabs.some(({grab})=>grab.idx.length)) return;
    beginChange();
    moveGrabs(sm.pos, grabs, 1);  // added where brush and mirror image overlap, never one over the other
    for (const g of grabs) touch(g.grab.idx);
    refresh('local');
    return;
  }
  const hit = hitAt(e);
  if (!hit) return;
  const local = toLocal(hit.point);
  // dabs at even spacing between the last dab and here, so a fast stroke does not leave beads
  const [lx, ly, lz] = stroke.last;
  const dist = Math.hypot(local[0] - lx, local[1] - ly, local[2] - lz);
  const n = Math.min(24, Math.floor(dist / stroke.spacing));
  if (!n) return;
  const centres = [];
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    centres.push([lx + (local[0] - lx) * t, ly + (local[1] - ly) * t, lz + (local[2] - lz) * t]);
  }
  dabsAt(centres, stroke.r, e);
  stroke.last = local;
}

/** the ring under the mouse: on the form, or hidden beside it and while the view turns */
function updateRing(e) {
  const hit = !(e.buttons & 6) && !sc.ballMode && !th.on && hitAt(e);
  if (!hit) { hide3d(); return; }
  const kind = (stroke ? stroke.tool : toolFor(e)) === 'smooth' ? 'smooth' : sc.sub !== e.altKey ? 'sub' : 'add';
  placeRing(hit, stroke ? stroke.r * meanScale() : worldRadius(hit), kind);
}
const meanScale = () => { const s = new THREE.Vector3().setFromMatrixScale(sm.mesh.matrixWorld); return ((s.x + s.y + s.z) / 3) || 1; };

let lastMove = null;
vp.addEventListener('pointermove', (e) => {
  if (!sc.on || !sm.mesh || sc.strandMode) { hide3d(); return; }
  lastMove = e;
  if (frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(() => {
    frameQueued = false;
    const ev = lastMove;
    if (!sc.on || !sm.mesh || !ev) return;
    if (stroke) moveStroke(ev);
    updateRing(ev);
  });
}, true);

function endStroke() {
  if (!stroke) return;
  const {started,paint}=stroke;
  stroke = null;
  if (paint) sc.onChange?.();
  if (started && sm.mesh) refresh('end');
  sculptStatus('');
}
// Keep the dabs already applied to the local mesh and their existing undo entry.
(hooks.webglPause ||= []).push(() => { lastMove = null; endStroke(); hide3d(); });
vp.addEventListener('pointerup', endStroke, true);
vp.addEventListener('pointercancel', endStroke, true);
vp.addEventListener('pointerleave', () => hide3d());

/** wheel with Ctrl changes the brush size instead of zooming (the plain wheel still zooms) */
vp.addEventListener('wheel', (e) => {
  if (!sc.on || !e.ctrlKey) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  sc.setRadius(sc.radius * (e.deltaY > 0 ? 0.9 : 1.1));
}, { capture: true, passive: false });

export function hideRing() { hide3d(); }
