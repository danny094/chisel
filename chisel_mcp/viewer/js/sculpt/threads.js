// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- threads: data and drawing (the tool is threadtool.js, posing pose.js). Points in Blender world coordinates;
// a point on a part moves with it, a free point is a joint. Each group has its colour, its main thread is thicker,
// a point's ball grows with its strength. Drawn on top of the model like Blender's bones.
import * as THREE from 'three';
import { api } from '../core.js';
import { camera, renderer, scene, toThree } from '../scene.js';

export const th = { nodes: [], threads: [], main: {}, on: false, rev: 0, sel: null };  // rev: counts edits; sel: chosen thread
const COLORS = [0xf5b041, 0x4b8bf5, 0x6cc644, 0xe5534b, 0xb37feb, 0x3fc1c9, 0xf06292, 0x9ccc65];
let seq = 0;
export const newId = (p) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export const nodeById = (id) => th.nodes.find((n) => n.id === id);
export const threadsOf = (id) => th.threads.filter((t) => t.a === id || t.b === id);
export const otherEnd = (t, id) => (t.a === id ? t.b : t.a);

/** the project's threads (when Sculpt mode starts); an answer that comes after an edit here is dropped */
export async function loadThreads() {
  const rev = th.rev;
  try {
    const data = await api('/api/sculpt/threads');
    if (rev === th.rev) Object.assign(th, { nodes: data.nodes || [], threads: data.threads || [], main: data.main || {} });
  } catch { /* none yet */ }
  draw();
}
let saving = null;
export function saveThreads() {  // after every edit; no Blender, no step
  th.rev++;
  clearTimeout(saving);
  saving = setTimeout(() => api('/api/sculpt/threads', { method: 'POST', body: JSON.stringify(th) }).catch(() => {}), 150);
}

/** groups: threads that share points; the colour follows the group id, merged groups take the first one */
export function regroup() {
  const owner = new Map();
  for (const t of th.threads) {
    const g = owner.get(t.a) || owner.get(t.b) || t.group;
    for (const id of [t.a, t.b]) {
      const old = owner.get(id);
      if (old && old !== g) for (const u of th.threads) if (u.group === old) u.group = g;
      owner.set(id, g);
    }
    t.group = g;
  }
  const groups = new Set(th.threads.map((t) => t.group));
  for (const g of Object.keys(th.main)) if (!groups.has(g) || !th.threads.some((t) => t.id === th.main[g] && t.group === g)) delete th.main[g];
  for (const t of th.threads) if (!th.main[t.group]) th.main[t.group] = t.id;  // the first thread of a group
  for (const n of [...th.nodes]) if (!threadsOf(n.id).length) th.nodes.splice(th.nodes.indexOf(n), 1);
}

const colorOf = (g) => {
  const groups = [...new Set(th.threads.map((t) => t.group))].sort();
  return COLORS[Math.max(0, groups.indexOf(g)) % COLORS.length];
};

// ---- drawing
const group = new THREE.Group();
group.name = 'chisel-threads';
group.visible = false;
scene.add(group);
const cyl = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
cyl.translate(0, 0.5, 0);
const ball = new THREE.SphereGeometry(1, 16, 10);
const mats = new Map();
const mat = (color, opacity = 1) => {
  const key = `${color}:${opacity}`;
  if (!mats.has(key)) mats.set(key, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false }));
  return mats.get(key);
};

/** world size of `px` screen pixels at point p: threads and points keep their size on screen when zooming */
function pxAt(p, px) {
  const d = camera.position.distanceTo(p);
  return (px * 2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / (renderer.domElement.clientHeight || 1);
}
/** sized every frame, before it is drawn */
function screenSized(mesh, px, stretch = null) {
  mesh.onBeforeRender = () => {
    if (stretch) {
      const r = pxAt(stretch.mid, px);
      mesh.scale.set(r, stretch.len, r);
    } else {
      mesh.scale.setScalar(pxAt(mesh.position, px));
    }
    mesh.updateMatrixWorld();
  };
}

export const nodeWorld = (n) => toThree(n.p);

function tube(a, b, px, material) {
  const d = b.clone().sub(a);
  const m = new THREE.Mesh(cyl, material);
  m.position.copy(a);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  m.frustumCulled = false;
  screenSized(m, px, { mid: a.clone().add(b).multiplyScalar(0.5), len: Math.max(d.length(), 1e-6) });
  m.renderOrder = 997;
  return m;
}

export function draw(extra = null) {
  group.clear();
  group.visible = th.on;
  if (!th.on) return;
  for (const t of th.threads) {
    const a = nodeById(t.a), b = nodeById(t.b);
    if (!a || !b) continue;
    const main = th.main[t.group] === t.id;
    group.add(tube(nodeWorld(a), nodeWorld(b), main ? 3.5 : 1.8, mat(colorOf(t.group))));  // main thread: thicker
    if (th.sel === t.id) {  // the chosen thread: a white halo
      const halo = tube(nodeWorld(a), nodeWorld(b), main ? 6 : 4.5, mat(0xffffff, 0.55));
      halo.renderOrder = 996;
      group.add(halo);
    }
    if (main) {  // the parent side of the main thread: a wide ring in the group colour
      const root = new THREE.Mesh(ball, mat(colorOf(t.group), 0.3));
      root.position.copy(nodeWorld(a));
      root.frustumCulled = false;
      screenSized(root, 17);
      root.renderOrder = 995;
      group.add(root);
    }
  }
  for (const n of th.nodes) {
    const g = threadsOf(n.id)[0]?.group;
    const s = new THREE.Mesh(ball, mat(colorOf(g)));
    s.position.copy(nodeWorld(n));
    s.frustumCulled = false;
    screenSized(s, 4 + 6 * n.w);  // the stronger, the bigger (4-10 px)
    s.renderOrder = 998;
    s.userData.node = n.id;
    group.add(s);
    if (!n.part) {  // a free joint: a ring around it
      const ring = new THREE.Mesh(ball, mat(0xffffff, 0.25));
      ring.position.copy(s.position);
      ring.frustumCulled = false;
      screenSized(ring, 13);
      ring.renderOrder = 996;
      group.add(ring);
    }
  }
  if (extra) group.add(tube(extra.from, extra.to, 1.8, mat(0xffffff, 0.7)));  // the thread being drawn
}

/** the point ball under a ray, if any */
export function nodeAt(ray) {
  const balls = group.children.filter((o) => o.userData.node);
  const hit = ray.intersectObjects(balls, false)[0];
  return hit ? nodeById(hit.object.userData.node) : null;
}

/** parts connected over threads: [{owner, weight}] from one part outward; owner = part name or 'node:<id>' */
export function followers(part) {
  const ownerOf = (n) => (n.part ? n.part : `node:${n.id}`);
  const factor = new Map([[part, 1]]);
  const queue = [part];
  while (queue.length) {
    const cur = queue.shift();
    const f = factor.get(cur);
    const mine = th.nodes.filter((n) => ownerOf(n) === cur);
    for (const n of mine) {
      for (const t of threadsOf(n.id)) {
        const o = nodeById(otherEnd(t, n.id));
        if (!o) continue;
        const who = ownerOf(o);
        const next = f * o.w;
        if (next > (factor.get(who) ?? 0) + 1e-6) { factor.set(who, next); queue.push(who); }
      }
    }
  }
  return factor;
}
