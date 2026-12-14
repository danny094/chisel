// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- editing threads (threads mode): click a thread to choose it, then like Blender G moves it and S makes it
// longer / shorter around its middle (click confirms, Esc / right click cancels). Alt+drag a point moves just that
// end, onto another part or into space. Right click on a thread: Set Parent (it becomes the group's main thread,
// the others hang on it), swap the parent side, move, scale, delete.
import * as THREE from 'three';
import { hooks, isTyping } from '../core.js';
import { camera, renderer, root, toBlender, toThree, vp } from '../scene.js';
import { sm } from './mesh.js';
import { menuExtras } from './parts.js';
import { sc, sculptStatus } from './state.js';
import { draw, nodeAt, nodeById, regroup, saveThreads, th } from './threads.js';

const ray = new THREE.Raycaster();
function aim(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  return ray;
}
function screen(p) {
  const r = renderer.domElement.getBoundingClientRect();
  const v = p.clone().project(camera);
  return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height];
}
const facing = (p) => new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), p);

/** the thread drawn nearest to the mouse, within 7 screen pixels */
export function threadAt(e) {
  let best = null;
  for (const t of th.threads) {
    const a = nodeById(t.a), b = nodeById(t.b);
    if (!a || !b) continue;
    const [ax, ay] = screen(toThree(a.p)), [bx, by] = screen(toThree(b.p));
    const dx = bx - ax, dy = by - ay;
    const k = Math.max(0, Math.min(1, ((e.clientX - ax) * dx + (e.clientY - ay) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(e.clientX - (ax + dx * k), e.clientY - (ay + dy * k));
    if (d < 7 && (!best || d < best.d)) best = { d, t };
  }
  return best?.t || null;
}

function choose(id) { th.sel = id; draw(); }

// ---- G / S on the chosen thread
let modal = null;  // {kind, t, a0, b0, x0, y0, plane, start}
function begin(kind, e) {
  const t = th.threads.find((x) => x.id === th.sel);
  if (!t || modal) return;
  const a = nodeById(t.a), b = nodeById(t.b);
  const mid = toThree(a.p).add(toThree(b.p)).multiplyScalar(0.5);
  modal = { kind, t, a0: [...a.p], b0: [...b.p], x0: e.clientX, y0: e.clientY, plane: facing(mid), mid };
  modal.start = aim(e).ray.intersectPlane(modal.plane, new THREE.Vector3()) || mid.clone();
  sculptStatus(kind === 'move' ? 'Faden verschieben: Maus bewegen, Klick bestätigt, Esc bricht ab'
    : 'Faden skalieren: Maus zur Mitte = kürzer, weg = länger · Klick bestätigt, Esc bricht ab');
}
function update(e) {
  const a = nodeById(modal.t.a), b = nodeById(modal.t.b);
  if (modal.kind === 'move') {
    const p = aim(e).ray.intersectPlane(modal.plane, new THREE.Vector3());
    if (!p) return;
    const d = p.sub(modal.start);
    a.p = toBlender(toThree(modal.a0).add(d));
    b.p = toBlender(toThree(modal.b0).add(d));
  } else {
    const [mx, my] = screen(modal.mid);
    const f = Math.max(0.05, Math.hypot(e.clientX - mx, e.clientY - my) / (Math.hypot(modal.x0 - mx, modal.y0 - my) || 1));
    a.p = toBlender(modal.mid.clone().lerp(toThree(modal.a0), f));
    b.p = toBlender(modal.mid.clone().lerp(toThree(modal.b0), f));
  }
  draw();
}
function end(ok) {
  if (!modal) return;
  if (!ok) { nodeById(modal.t.a).p = modal.a0; nodeById(modal.t.b).p = modal.b0; }
  modal = null;
  draw();
  if (ok) saveThreads();
  sculptStatus('');
}

// ---- Alt+drag a point
let dragging = null;  // {node, plane}
(hooks.webglPause ||= []).push(() => {
  end(false);
  if (!dragging) return;
  Object.assign(dragging.node, dragging.original);
  dragging = null;
  draw();
});
function partUnder(e) {
  aim(e);
  const targets = sm.mesh ? [sm.mesh] : [];
  root?.traverse((o) => { if (o.isMesh && o.visible) targets.push(o); });
  const hit = ray.intersectObjects(targets, false)[0];
  return hit ? { part: hit.object === sm.mesh ? sm.obj : hit.object.userData?.name || hit.object.name, point: hit.point } : null;
}

// capture, before threadtool.js: a running G / S, Alt on a point, a click on a thread
vp.addEventListener('pointerdown', (e) => {
  if (!sc.on || !th.on || e.target !== renderer.domElement || sc.busy) return;
  if (modal) {
    e.preventDefault(); e.stopImmediatePropagation();
    end(e.button === 0);
    return;
  }
  if (e.button !== 0) return;
  const n = nodeAt(aim(e));
  if (n && e.altKey) {
    e.preventDefault(); e.stopImmediatePropagation();
    dragging = { node: n, plane: facing(toThree(n.p)), original: { p: n.p, part: n.part } };
    try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    return;
  }
  if (n) return;  // a point: strength (threadtool.js)
  const t = threadAt(e);
  if (t) { e.preventDefault(); e.stopImmediatePropagation(); choose(t.id); return; }
  if (th.sel) choose(null);
}, true);

vp.addEventListener('pointermove', (e) => {
  if (!sc.on || !th.on) return;
  if (modal) { e.stopImmediatePropagation(); update(e); return; }
  if (!dragging) return;
  e.stopImmediatePropagation();
  const at = partUnder(e);
  const p = at ? at.point : aim(e).ray.intersectPlane(dragging.plane, new THREE.Vector3());
  if (!p) return;
  dragging.node.p = toBlender(p);
  dragging.node.part = at ? at.part : null;
  draw();
}, true);

vp.addEventListener('pointerup', () => {
  if (dragging) { dragging = null; regroup(); draw(); saveThreads(); }
}, true);
vp.addEventListener('contextmenu', (e) => { if (modal) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);

window.addEventListener('keydown', (e) => {
  if (!sc.on || !th.on || isTyping(e.target)) return;
  if (e.key === 'Escape' && modal) { e.preventDefault(); e.stopImmediatePropagation(); end(false); return; }
  if (e.key === 'Enter' && modal) { e.preventDefault(); end(true); return; }
  const k = e.key.toLowerCase();
  if (!th.sel || modal || e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === 'g' || k === 's') {
    e.preventDefault(); e.stopImmediatePropagation();
    begin(k === 'g' ? 'move' : 'scale', lastMouse);
  } else if (k === 'x' || k === 'delete') {
    e.preventDefault(); e.stopImmediatePropagation();
    remove(th.sel);
  }
}, true);
let lastMouse = { clientX: 0, clientY: 0 };
vp.addEventListener('pointermove', (e) => { lastMouse = e; });

function remove(id) {
  th.threads = th.threads.filter((t) => t.id !== id);
  if (th.sel === id) th.sel = null;
  regroup(); draw(); saveThreads();
}

// right click on a thread (before the point / part entries of threadtool.js)
menuExtras.unshift((e) => {
  if (!th.on || nodeAt(aim(e))) return [];
  const t = threadAt(e);
  if (!t) return [];
  choose(t.id);
  const main = th.main[t.group] === t.id;
  const items = [];
  if (!main) {
    items.push({ label: 'Set Parent', title: 'Dieser Faden wird der Hauptfaden: die anderen Fäden der Gruppe hängen an ihm', run: () => {
      th.main[t.group] = t.id; draw(); saveThreads();
    } });
  } else {
    items.push({ label: 'Parent-Seite tauschen', title: 'Das andere Ende des Hauptfadens wird zur festen Seite, von der aus gedreht wird', run: () => {
      [t.a, t.b] = [t.b, t.a]; draw(); saveThreads();
    } });
  }
  items.push(
    { label: 'Verschieben (G)', title: 'Den ganzen Faden verschieben', run: () => begin('move', e) },
    { label: 'Skalieren (S)', title: 'Den Faden um seine Mitte länger oder kürzer machen', run: () => begin('scale', e) },
    { label: 'Faden löschen', title: 'Diesen Faden entfernen (Taste X)', run: () => remove(t.id) },
  );
  return items;
});

export const threadEditing = () => !!(modal || dragging);
