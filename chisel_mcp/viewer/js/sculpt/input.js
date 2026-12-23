// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- mouse on the sculpt mesh. Left drag sculpts only when started on the model. Middle drag orbits;
// Alt carves instead of building, Shift smooths. The brush size is in screen pixels; the ring lies on the form (ring.js).
import * as THREE from 'three';
import { fixedSegment, restoreCoverage } from './fixed-crease.js';
import { hooks } from '../core.js';
import { camera, renderer, vp } from '../scene.js';
import { paintProtection } from './brushmask.js';
import { follow, facingLocks } from "./profiles.js";
import { steep, candidates, dab, gather, mirroredDab, moveGrabs } from './brushes.js';
import { drawRegion, drawSurface, refresh, sm, touch } from './mesh.js';
import { hideRing as hide3d, placeRing } from './ring.js';
import { th } from './threads.js';
import { sc, pushUndo, sculptStatus } from './state.js';

const ray = new THREE.Raycaster();
ray.firstHitOnly = true;
const ndc = new THREE.Vector2();

function hitAt(e, target = sm.mesh) {
  if (sm.look?.opacity === 0 || !sm.mesh) return null;
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObject(target, false)[0];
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
  if (stroke.fixed) {
    for (const c of centres) {
      const ids = fixedSegment(sm, stroke.fixed, c);
      if (ids.length) touch(ids);
    }
    if (sm.moved.list.length) refresh('local');
    return;
  }
  const tool = toolFor(e);
  const sub = stroke.sub !== e.altKey;
  const all = stroke.mirror ? [...centres, ...centres.map(mirrored)] : centres;
  const region = stroke.draw && drawRegion(all, r * 1.05);
  const cand = region?.points ?? candidates(sm.pos, all, r * 1.05);
  if (stroke.paint) {
    for (const c of all) {
      const {idx}=gather(sm.pos,c,r,cand), value=e.altKey ? 0 : Math.fround(sm.draft?.weight ?? 1);
      if (!idx.some(i=>(sm.mask?.bits[i] || 0)!==value)) continue;
      if (!stroke.recorded) { pushUndo(true); stroke.recorded=true; }
      paintProtection(sm,idx,value);
    }
    return;
  }
  const mask = sm.effectLocks ? null : sm.mask?.bits, locks = stroke.locks;
  const sample = stroke.mirror ? mirroredDab : dab;
  for (const c of centres) {
    if (!stroke.before && (mask || locks) && !gather(sm.pos, c, r, cand, mask, locks).idx.length &&
        !(stroke.mirror && gather(sm.pos, mirrored(c), r, cand, mask, locks).idx.length)) continue;
    beginChange();
    const normals = tool === 'draw' && stroke.draw ? stroke.draw.normals : sm.nrm;
    touch(sample(tool, sm.pos, normals, c, r, stroke.strength, sub, sm.nb, cand, mask, locks, tool === 'draw' && stroke.profile.sharp ? steep : undefined));
  }
  if (!stroke.before) return;
  refresh('local', region?.nodes);
}

let stroke = null;
hooks.sculptStrokeActive = () => !!stroke;
// Never let a late pointerup paint into a restored or newly activated mask.
hooks.endMaskStroke = () => {
  if (!stroke?.paint) return;
  lastMove = null;
  stroke = null;
};
function beginChange() {
  // A brush can hit a surface but still move no vertices. Don't evict an
  // undo step or publish dirty state until we know the final delta.
  if (stroke.before) return;
  stroke.before = sm.pos.slice();
  if (stroke.draw) {
    stroke.draw.surface = drawSurface(stroke.before);
    stroke.draw.normals = sm.nrm.slice();
  }
}
let frameQueued = false;

vp.addEventListener('pointerdown', (e) => {
  if (!sc.on || e.button !== 0 || e.target !== renderer.domElement || sc.busy) return;
  if (sc.ballMode || th.on || sc.strandMode || e.ctrlKey || e.metaKey) return;  // ball.js / threadtool.js / parts.js
  if (stroke) return;
  if (sm.hasGroom && !sm.paintMask && !sm.draft) {
    e.preventDefault();e.stopImmediatePropagation();
    sculptStatus(window.chiselLang==='en'?'Skin bound to hair. Use the remesh preview to rebind.':'Haut mit Haarbindung. Neubindung über die Remesh-Vorschau.',true);
    return;
  }
  if (sm.look?.opacity === 0) {
    if (e.pointerType !== 'touch') { e.preventDefault(); e.stopImmediatePropagation(); }
    return;
  }
  lastMove = null;
  const base = !sm.paintMask && toolFor(e) === 'crease' && sm.fixed;
  const hit = hitAt(e, base ? base.surface : sm.mesh);
  if (!hit) {
    // A missed pen/mouse stroke owns this press too. Keep touch navigation available.
    if (e.pointerType !== 'touch') {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
  const local = toLocal(hit.point);
  // Two starts on one front-facing plane have equal camera depth, but
  // different ray lengths. Use projected depth only in fixed crease.
  const r = base ? localRadius(hit) * ray.ray.direction.dot(camera.getWorldDirection(new THREE.Vector3())) : localRadius(hit);
  stroke = { pointer: e.pointerId, x: e.clientX, y: e.clientY, r, last: local, spacing: r * 0.15, paint:sm.paintMask, tool:sm.paintMask ? 'mask' : toolFor(e) };
  stroke.profile = stroke.paint ? {} : { ...sc.profile };
  stroke.strength = sc.strength;
  stroke.mirror = sc.mirror;
  stroke.sub = sc.sub;
  stroke.locks = sm.effectLocks ?? sm.native?.mask.bits;
  if (stroke.profile.front) {
    const view = camera.getWorldDirection(new THREE.Vector3()).negate()
      .applyMatrix3(new THREE.Matrix3().getNormalMatrix(sm.mesh.matrixWorld).transpose());
    stroke.locks = facingLocks(base?.normals ?? sm.nrm, view, stroke.locks);
  }
  if (stroke.profile.stabilize && ['draw','crease'].includes(stroke.tool))
    stroke.cursor = {x:e.clientX, y:e.clientY};
  if (base) {
    stroke.before = sm.pos.slice();
    stroke.fixed = { base, locks:stroke.locks, previous: new Map(), r, strength: sc.strength, mirror: sc.mirror, ridge: sc.sub !== e.altKey };
    base.history.set(stroke.before, stroke.fixed.previous);
  }
  if (stroke.tool === 'draw' || base) {
    stroke.draw = { step: sc.radius * 0.15, carry: 0, pending: [], missed: false };
    if (base) stroke.draw.surface = base.surface;
  }
  if (stroke.tool === 'move') {
    stroke.grab = gather(sm.pos, local, r,null,sm.effectLocks ? null : sm.mask?.bits,stroke.locks);
    stroke.base = Float32Array.from(stroke.grab.idx.flatMap((i) => [sm.pos[3 * i], sm.pos[3 * i + 1], sm.pos[3 * i + 2]]));
    if (sc.mirror) {
      stroke.mgrab = gather(sm.pos, [-local[0], local[1], local[2]], r,null,sm.effectLocks ? null : sm.mask?.bits,stroke.locks);
      stroke.mbase = Float32Array.from(stroke.mgrab.idx.flatMap((i) => [sm.pos[3 * i], sm.pos[3 * i + 1], sm.pos[3 * i + 2]]));
    }
    // drag on the plane through the hit, facing the camera
    stroke.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), hit.point);
    stroke.start = hit.point.clone();
    stroke.originX = e.clientX;
    stroke.originY = e.clientY;
  } else {
    dabsAt([local], r, e);
  }
}, true);

// Measure Draw along the pointer path in CSS pixels, independent of depth
// already carved by this stroke. Raycast each fixed step against the surface.
function drawSegment(e) {
  const path = stroke.draw;
  const dx = e.clientX - stroke.x, dy = e.clientY - stroke.y;
  const distance = Math.hypot(dx, dy);
  if (!distance) return;
  const hit = hitAt(e, path.surface);
  if (stroke.fixed && !hit) {
    stroke.fixed.last = null;
    path.missed = true;
    path.carry = 0;
    return;
  }
  if (path.missed) {
    if (hit) {
      path.missed = false;
      dabsAt([toLocal(hit.point)], stroke.r, e);
    }
    return;
  }
  let next = path.step - path.carry;
  while (next <= distance + 1e-7) {
    const t = Math.min(1, next / distance);
    const sample = hitAt({ clientX: stroke.x + dx * t, clientY: stroke.y + dy * t }, path.surface);
    if (sample) dabsAt([toLocal(sample.point)], stroke.r, e);
    else if (stroke.fixed) stroke.fixed.last = null;
    next += path.step;
  }
  // Break the path on a miss. Don't interpolate from a stale 3D hit on re-entry.
  path.missed = !hit;
  path.carry = hit ? Math.max(0, distance + path.step - next) : 0;
}

function flushDraw() {
  for (const event of stroke.draw.pending) {
    drawSegment(event);
    stroke.x = event.clientX;
    stroke.y = event.clientY;
  }
  stroke.draw.pending.length = 0;
}

function moveStroke(e) {
  if (stroke.tool === 'move') {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const p = ray.ray.intersectPlane(stroke.plane, new THREE.Vector3());
    if (!p) return;
    const a = toLocal(stroke.start);
    // A return to the press pixel must exactly restore the grab baseline.
    const b = e.clientX === stroke.originX && e.clientY === stroke.originY ? a : toLocal(p);
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const grabs = [{ grab: stroke.grab, base: stroke.base, delta: d }];
    if (stroke.mgrab) grabs.push({ grab: stroke.mgrab, base: stroke.mbase, delta: [-d[0], d[1], d[2]] });
    if (!grabs.some(({grab})=>grab.idx.length)) return;
    beginChange();
    moveGrabs(sm.pos, grabs, stroke.strength);  // added where brush and mirror image overlap, never one over the other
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

// The visible cursor remains under the pointer, the ring tracks the brush.
function guided(e) {
  const p=stroke?.cursor;
  if (!p) return e;
  follow(p,e,stroke.profile);
  const rect=vp.getBoundingClientRect(), line=document.getElementById('scGuide');
  const dx=e.clientX-p.x, dy=e.clientY-p.y;
  line.hidden=false;
  line.style.width=Math.hypot(dx,dy)+'px';
  line.style.transform='translate('+(p.x-rect.left)+'px,'+(p.y-rect.top)+'px) rotate('+Math.atan2(dy,dx)+'rad)';
  return {clientX:p.x,clientY:p.y,pointerId:e.pointerId,buttons:e.buttons,altKey:e.altKey,shiftKey:e.shiftKey};
}
let lastMove = null;
vp.addEventListener('pointermove', (e) => {
  if (!sc.on || !sm.mesh || sc.strandMode || sc.busy) { hide3d(); return; }
  if (stroke && stroke.pointer !== e.pointerId) return;
  if (stroke?.fixed && sm.fixed !== stroke.fixed.base) { hooks.cancelFixedStroke(); return; }
  e=guided(e);
  if (stroke?.draw) stroke.draw.pending.push(e);
  lastMove = e;
  if (frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(() => {
    frameQueued = false;
    const ev = lastMove;
    if (!sc.on || !sm.mesh || !ev) return;
    lastMove = null;
    if (stroke && stroke.pointer === ev.pointerId) {
      if (stroke.draw) flushDraw();
      else moveStroke(ev);
      stroke.x = ev.clientX;
      stroke.y = ev.clientY;
    }
    updateRing(ev);
  });
}, true);

hooks.cancelFixedStroke = function cancelFixedStroke() {
  if (!stroke?.fixed) return false;
  lastMove = null;
  document.getElementById('scGuide').hidden=true;
  const { before, fixed } = stroke;
  stroke = null;
  if (sm.fixed === fixed.base) {
    sm.pos.set(before);
    restoreCoverage(fixed.base, before);
    refresh();
  }
  return true;
};

function endStroke() {
  if (!stroke) return;
  document.getElementById('scGuide').hidden=true;
  const {before,paint,fixed}=stroke;
  stroke = null;
  if (paint) sc.onChange?.();
  if (before && sm.mesh) {
    refresh('end');
    if (before.some((value, i) => value !== sm.pos[i])) {
      if (!fixed) sm.fixed = null;
      sc.dirty = true;
      pushUndo(false, before);
    }
  }
  sculptStatus('');
}
// Keep the dabs already applied to the local mesh and their existing undo entry.
(hooks.webglPause ||= []).push(() => { lastMove = null; endStroke(); hide3d(); });
function release(e) {
  if (!stroke || e.pointerId !== stroke.pointer) return;
  if (stroke.fixed && (e.type !== 'pointerup' || stroke.fixed.base !== sm.fixed)) { hooks.cancelFixedStroke(); return; }
  lastMove = null;
  try {
    if (e.type === 'pointerup' && sc.on && sm.mesh) {
      e=guided(e);
      if (stroke.draw) {
        stroke.draw.pending.push(e);
        flushDraw();
        if (stroke.fixed) {
          const end = hitAt(e, stroke.fixed.base.surface);
          if (end) dabsAt([toLocal(end.point)], stroke.r, e);
        }
      } else if (stroke.x !== e.clientX || stroke.y !== e.clientY) moveStroke(e);
    }
  } finally {
    endStroke();
  }
}
vp.addEventListener('pointerup', release, true);
vp.addEventListener('pointercancel', release, true);
vp.addEventListener('lostpointercapture', release, true);
vp.addEventListener('pointerleave', () => hide3d());

// Resize at the wheel hit even when no pointermove follows. Leave plain zoom to OrbitControls.
vp.addEventListener('wheel', (e) => {
  if (!sc.on || !(e.ctrlKey || e.metaKey) || !e.deltaY) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  // Stay responsive at 4–5 px, where rounding a 10% step can leave the radius stuck.
  const delta = Math.max(1, sc.radius * 0.1);
  sc.setRadius(sc.radius + (e.deltaY > 0 ? -delta : delta));
  if (sm.mesh && !sc.strandMode && e.target === renderer.domElement) updateRing(e);
}, { capture: true, passive: false });

export function hideRing() { hide3d(); }
