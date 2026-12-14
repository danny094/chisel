// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- posing over threads (threads mode): drag a part to move it, Shift+drag turns it around its joint (the point
// of the thread that leads towards the group's main thread). Connected parts go along by the strength of their
// thread point, multiplied along the way (100 % = rigid, 50 % = half). The placement goes to Blender as one step
// when the threads mode ends (or sculpting ends).
import * as THREE from 'three';
import { api } from '../core.js';
import { camera, loadVersion, renderer, root, toBlender, toThree } from '../scene.js';
import { sm } from './mesh.js';
import { draw, followers, nodeById, otherEnd, saveThreads, th, threadsOf } from './threads.js';

const C = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);  // Blender -> three world
const Ci = C.clone().invert();
export const pose = { deltas: new Map(), drag: null };  // part -> accumulated three-world matrix

const nameOf = (o) => o.userData?.name || o.name;
function objectsOf(part) {
  const out = [];
  if (part === sm.obj && sm.mesh) out.push(sm.mesh, ...sm.hidden);
  root?.children.forEach((o) => { if (nameOf(o) === part && !out.includes(o)) out.push(o); });
  return out;
}
function centreOf(part) {
  const box = new THREE.Box3();
  for (const o of objectsOf(part)) box.expandByObject(o);
  return box.isEmpty() ? null : box.getCenter(new THREE.Vector3());
}

function moveObject(o, d) {
  if (o === sm.mesh) { o.matrix.premultiply(d); o.matrixWorldNeedsUpdate = true; return; }
  o.updateMatrix();
  o.matrix.premultiply(d);
  o.matrix.decompose(o.position, o.quaternion, o.scale);
}

/** the step for one owner: the full step scaled by the follow factor f */
function partial(step, f) {
  if (step.kind === 'move') return new THREE.Matrix4().makeTranslation(step.v.clone().multiplyScalar(f));
  const p = step.pivot;
  return new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(step.axis, step.angle * f))
    .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
}

function applyStep(step) {
  const f = followers(pose.drag.part);
  for (const [owner, k] of f) {
    if (k <= 1e-4) continue;
    const d = partial(step, k);
    if (owner.startsWith('node:')) {
      const n = nodeById(owner.slice(5));
      if (n) n.p = toBlender(toThree(n.p).applyMatrix4(d));
      continue;
    }
    for (const o of objectsOf(owner)) moveObject(o, d);
    for (const n of th.nodes) if (n.part === owner) n.p = toBlender(toThree(n.p).applyMatrix4(d));
    pose.deltas.set(owner, d.clone().multiply(pose.deltas.get(owner) || new THREE.Matrix4()));
  }
  draw();
}

/** the joint a part turns around: its point whose thread leads closest to the group's main thread */
function pivotOf(part) {
  const ownerOf = (n) => (n.part ? n.part : `node:${n.id}`);
  const mainT = th.threads.find((t) => Object.values(th.main).includes(t.id) && [t.a, t.b].some((id) => nodeById(id)?.part === part))
    || th.threads.find((t) => Object.values(th.main).includes(t.id));
  const rootOwner = mainT ? ownerOf(nodeById(mainT.a)) : null;
  const dist = new Map(rootOwner ? [[rootOwner, 0]] : []);
  const queue = rootOwner ? [rootOwner] : [];
  while (queue.length) {
    const cur = queue.shift();
    for (const n of th.nodes.filter((x) => ownerOf(x) === cur)) {
      for (const t of threadsOf(n.id)) {
        const who = ownerOf(nodeById(otherEnd(t, n.id)));
        if (!dist.has(who)) { dist.set(who, dist.get(cur) + 1); queue.push(who); }
      }
    }
  }
  let best = null;
  for (const n of th.nodes.filter((x) => x.part === part)) {
    for (const t of threadsOf(n.id)) {
      const d = dist.get(ownerOf(nodeById(otherEnd(t, n.id))));
      if (d !== undefined && d < (dist.get(part) ?? Infinity) && (!best || d < best.d)) best = { d, n };
    }
  }
  return best ? toThree(best.n.p) : centreOf(part);
}

const ray = new THREE.Raycaster();
function rayAt(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  return ray;
}
function screenOf(p) {
  const r = renderer.domElement.getBoundingClientRect();
  const v = p.clone().project(camera);
  return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
}

export function startPose(e, part, point) {
  const facing = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), point);
  const pivot = e.shiftKey ? pivotOf(part) : null;
  pose.drag = { part, facing, last: point.clone(), turn: !!pivot, pivot, lastXY: [e.clientX, e.clientY] };
}

export function movePose(e) {
  const g = pose.drag;
  if (!g) return;
  if (g.turn) {
    const [px, py] = screenOf(g.pivot);
    const a0 = Math.atan2(-(g.lastXY[1] - py), g.lastXY[0] - px);
    const a1 = Math.atan2(-(e.clientY - py), e.clientX - px);
    let angle = a1 - a0;
    if (angle > Math.PI) angle -= 2 * Math.PI;
    if (angle < -Math.PI) angle += 2 * Math.PI;
    g.lastXY = [e.clientX, e.clientY];
    if (Math.abs(angle) < 1e-5) return;
    applyStep({ kind: 'turn', pivot: g.pivot, axis: camera.getWorldDirection(new THREE.Vector3()).negate(), angle });
    return;
  }
  const p = rayAt(e).ray.intersectPlane(g.facing, new THREE.Vector3());
  if (!p) return;
  const v = p.clone().sub(g.last);
  g.last = p;
  if (v.lengthSq() > 0) applyStep({ kind: 'move', v });
}

export function endPose() { pose.drag = null; saveThreads(); }

/** write the placement to Blender (one step); true when there was nothing or it worked */
export async function savePose() {
  if (!pose.deltas.size) return true;
  const deltas = {};
  for (const [part, d] of pose.deltas) {
    const b = Ci.clone().multiply(d).multiply(C);  // three-world delta -> Blender-world delta
    deltas[part] = b.transpose().toArray();  // toArray is column major: transposed = row major
  }
  const res = await api('/api/sculpt/pose', { method: 'POST', body: JSON.stringify({ deltas, threads: th }) });
  pose.deltas.clear();
  loadVersion(res.version);
  return true;
}
