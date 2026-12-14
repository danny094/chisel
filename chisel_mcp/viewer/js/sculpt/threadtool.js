// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the threads mode (button "Fäden", key T). Right click on a part -> "Verbinden": a thread follows the mouse,
// a click on another part (or into space: a free joint) fastens it. Right click on a point -> "Erweitern": a new
// thread out of that point. Press and hold a point, drag up / down: its strength (0-100 %). Drag a part: pose it
// (pose.js). Esc cancels a thread being drawn. Sculpting waits while the threads mode is on. Editing a thread
// (choose, G, S, Alt+drag a point, Set Parent) is threadedit.js.
import * as THREE from 'three';
import { $, hooks, isTyping } from '../core.js';
import { camera, controls, renderer, root, toBlender, vp } from '../scene.js';
import { sm } from './mesh.js';
import { menuExtras } from './parts.js';
import { threadAt } from './threadedit.js';
import { endPose, movePose, pose, savePose, startPose } from './pose.js';
import { sc, sculptStatus } from './state.js';
import { draw, newId, nodeAt, nodeById, regroup, saveThreads, th, threadsOf } from './threads.js';

const ray = new THREE.Raycaster();
const nameOf = (o) => o.userData?.name || o.name;
function aim(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  return ray;
}
/** the part under the mouse: {part, point} */
function partAt(e) {
  aim(e);
  const targets = sm.mesh ? [sm.mesh] : [];
  root?.traverse((o) => { if (o.isMesh && o.visible) targets.push(o); });
  const hit = ray.intersectObjects(targets, false)[0];
  return hit ? { part: hit.object === sm.mesh ? sm.obj : nameOf(hit.object), point: hit.point.clone() } : null;
}
/** a point in space at the depth of `near` (a free joint) */
function spaceAt(e, near) {
  aim(e);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), near || controls.target);
  return ray.ray.intersectPlane(plane, new THREE.Vector3());
}

let drawing = null;  // {from: node id | {part, point}} while a thread follows the mouse
let weighing = null; // {node, y, w}

export function setThreads(on) {
  if (on && sc.strandMode) return;
  if (!on && th.on && pose.deltas.size) {
    sc.busy = true;
    sculptStatus('Speichere die Pose in Blender …');
    savePose().then(() => sculptStatus('')).catch((err) => sculptStatus(err.message, true))
      .finally(() => { sc.busy = false; sc.onChange?.(); });
  }
  th.on = on && !!sm.mesh;
  drawing = null;
  $('sculptThreads').setAttribute('aria-pressed', String(th.on));
  vp.classList.toggle('scthreads', th.on);
  if (th.on) { draw(); sculptStatus('Fäden: Rechtsklick auf ein Teil → Verbinden · Teil ziehen: posen (Umschalt: drehen)'); }
  else draw();
}

function nodeFor(end) {  // an existing point, or a new one on a part / in space
  if (typeof end === 'string') return end;
  const n = { id: newId('n'), part: end.part || null, p: toBlender(end.point), w: 1 };
  th.nodes.push(n);
  return n.id;
}

function finish(e) {
  const at = partAt(e);
  const fromNode = typeof drawing.from === 'string' ? nodeById(drawing.from) : null;
  const near = fromNode ? new THREE.Vector3(...[fromNode.p[0], fromNode.p[2], -fromNode.p[1]]) : drawing.from.point;
  const end = nodeAt(aim(e))?.id || at || { part: null, point: spaceAt(e, near) };
  if (end.point === null) return;
  const a = nodeFor(drawing.from);
  const b = nodeFor(end);
  if (a === b) { drawing = null; regroup(); draw(); return; }
  const group = threadsOf(a)[0]?.group || threadsOf(b)[0]?.group || newId('g');
  th.threads.push({ id: newId('t'), a, b, group });
  th.rev++;
  drawing = null;
  regroup();
  draw();
  saveThreads();
  sculptStatus('Faden befestigt · Punkt gedrückt halten und hoch / runter ziehen: Stärke');
}

// left button: finish a thread, set a strength, or pose (capture: before the sculpt brushes)
vp.addEventListener('pointerdown', (e) => {
  if (!sc.on || !th.on || e.button !== 0 || e.target !== renderer.domElement || sc.busy) return;
  if (drawing) { e.preventDefault(); e.stopImmediatePropagation(); finish(e); return; }
  const n = nodeAt(aim(e));
  if (n) {
    e.preventDefault(); e.stopImmediatePropagation();
    weighing = { node: n, y: e.clientY, w: n.w };
    try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    return;
  }
  const at = partAt(e);
  if (!at) return;  // beside the model: the view turns
  e.preventDefault(); e.stopImmediatePropagation();
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
  startPose(e, at.part, at.point);
}, true);

vp.addEventListener('pointermove', (e) => {
  if (!sc.on || !th.on) return;
  if (weighing) {
    weighing.node.w = Math.min(1, Math.max(0, weighing.w + (weighing.y - e.clientY) / 150));
    draw();
    sculptStatus(`Stärke ${Math.round(weighing.node.w * 100)} %`);
    return;
  }
  if (pose.drag) { movePose(e); return; }
  if (drawing) {
    const fromNode = typeof drawing.from === 'string' ? nodeById(drawing.from) : null;
    const from = fromNode ? new THREE.Vector3(fromNode.p[0], fromNode.p[2], -fromNode.p[1]) : drawing.from.point;
    const to = partAt(e)?.point || spaceAt(e, from);
    if (to) draw({ from, to });
  }
}, true);

(hooks.webglPause ||= []).push(() => {
  const redraw = !!weighing;
  if (weighing) weighing.node.w = weighing.w;
  weighing = null;
  pose.drag = null;  // accumulated local pose deltas remain available for an explicit save
  if (redraw) draw();
});
vp.addEventListener('pointerup', () => {
  if (weighing) { weighing = null; saveThreads(); }
  if (pose.drag) endPose();
}, true);

window.addEventListener('keydown', (e) => {
  if (!sc.on || !sm.mesh || isTyping(e.target)) return;
  if (e.key === 'Escape' && drawing) { e.preventDefault(); e.stopImmediatePropagation(); drawing = null; draw(); sculptStatus(''); return; }
  if (e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault(); e.stopImmediatePropagation();
    setThreads(!th.on);
  }
}, true);

$('sculptThreads').addEventListener('click', () => setThreads(!th.on));

// right click menu (parts.js builds it): Verbinden on a part, Erweitern / Löschen on a point
menuExtras.push((e) => {
  if (!sm.mesh) return [];
  const n = th.on ? nodeAt(aim(e)) : null;
  if (n) {
    return [
      { label: 'Erweitern', title: 'Aus diesem Punkt einen weiteren Faden ziehen', run: () => { drawing = { from: n.id }; sculptStatus('Erweitern: auf ein Teil oder in den Raum klicken (Esc bricht ab)'); } },
      { label: 'Punkt löschen', title: 'Diesen Punkt und seine Fäden entfernen', run: () => {
        th.threads = th.threads.filter((t) => t.a !== n.id && t.b !== n.id);
        regroup(); draw(); saveThreads();
      } },
    ];
  }
  if (th.on && threadAt(e)) return [];  // a thread: its own entries (threadedit.js)
  const at = partAt(e);
  if (!at) return [];
  return [{ label: 'Verbinden (Faden)', title: 'Einen Faden von hier zu einem anderen Teil ziehen', run: () => {
    if (!th.on) setThreads(true);
    drawing = { from: { part: at.part, point: at.point } };
    sculptStatus('Verbinden: auf das andere Teil klicken (Esc bricht ab)');
  } }];
});

export function threadsOff() { if (th.on) setThreads(false); }
