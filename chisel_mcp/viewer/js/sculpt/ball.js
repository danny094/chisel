// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- "Kugel +" (key K): press on the form and drag, the drag is the size (a plain click: the size of the brush
// ring). Beside the model the ball sits at the depth of the view's centre. It becomes a part of its own with the
// density of the part you sculpt (sculpt_parts.py), and you sculpt it right away.
import * as THREE from 'three';
import { $, api, hooks, isTyping } from '../core.js';
import { camera, controls, renderer, root, scene, toBlender, vp } from '../scene.js';
import { changed, sm } from './mesh.js';
import { adopt } from './parts.js';
import { sc, sculptStatus } from './state.js';

sc.ballMode = false;
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const ghost = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16),
  new THREE.MeshBasicMaterial({ color: 0xf5b041, wireframe: true, transparent: true, opacity: 0.45, depthTest: false }));
ghost.renderOrder = 998;
ghost.visible = false;
scene.add(ghost);

function aim(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
}

/** where a press lands: on a part, else on the plane through the view's centre */
function landing(e) {
  aim(e);
  const targets = sm.mesh?.visible ? [sm.mesh] : [];
  root?.traverse((o) => { if (o.isMesh && o.visible) targets.push(o); });
  const hit = ray.intersectObjects(targets, false)[0];
  if (hit) return { point: hit.point.clone(), distance: hit.distance };
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), controls.target);
  const p = ray.ray.intersectPlane(plane, new THREE.Vector3());
  return p ? { point: p, distance: camera.position.distanceTo(p) } : null;
}

/** the brush ring's size there, in world units (a click without dragging) */
const ringRadius = (distance) => (sc.radius * 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / (renderer.domElement.clientHeight || 1);

hooks.dismissIdleBall = () => {
  if (drag) return false;
  if (sc.ballMode) setBallMode(false);
  return true;
};

export function setBallMode(on) {
  if (on && sc.strandMode) return;
  sc.ballMode = on && !!sm.mesh;
  $('sculptBall').setAttribute('aria-pressed', String(sc.ballMode));
  vp.classList.toggle('scball', sc.ballMode);
  sculptStatus(sc.ballMode ? 'Kugel: auf die Form klicken und ziehen (Esc bricht ab)' : '');
  if (!sc.ballMode) { ghost.visible = false; drag = null; }
}

let drag = null;
(hooks.webglPause ||= []).push(() => { drag = null; ghost.visible = false; });
vp.addEventListener('pointerdown', (e) => {
  if (!sc.on || !sc.ballMode || e.button !== 0 || e.target !== renderer.domElement || sc.busy) return;
  const at = landing(e);
  if (!at) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
  const facing = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), at.point);
  drag = { centre: at.point, facing, radius: ringRadius(at.distance), x: e.clientX, y: e.clientY };
  ghost.position.copy(at.point);
  ghost.scale.setScalar(drag.radius);
  ghost.visible = true;
}, true);

vp.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;  // still a click
  aim(e);
  const p = ray.ray.intersectPlane(drag.facing, new THREE.Vector3());
  if (!p) return;
  drag.radius = Math.max(p.distanceTo(drag.centre), 0.002);
  ghost.scale.setScalar(drag.radius);
}, true);

async function place() {
  const { centre, radius } = drag;
  drag = null;
  sc.busy = true;
  sc.onChange?.();
  sculptStatus('Lege die Kugel an …');
  try {
    const body = { center: toBlender(centre), radius: Math.round(radius * 10000) / 10000, like: sm.obj };
    if (sc.dirty) body.changed = changed();
    const res = await api('/api/sculpt/ball', { method: 'POST', body: JSON.stringify(body) });
    setBallMode(false);
    await adopt(res, `Neue Kugel: ${res.object}`);
  } catch (err) {
    sculptStatus(err.message, true);
  } finally {
    ghost.visible = false;
    sc.busy = false;
    sc.onChange?.();
  }
}
vp.addEventListener('pointerup', (e) => { if (drag && e.button === 0) place(); }, true);

$('sculptBall').addEventListener('click', () => setBallMode(!sc.ballMode));
window.addEventListener('keydown', (e) => {
  if (!sc.on || !sm.mesh || isTyping(e.target)) return;
  if (e.key === 'Escape' && sc.ballMode) { e.preventDefault(); setBallMode(false); return; }
  if (e.key.toLowerCase() === 'k' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    e.stopImmediatePropagation();
    setBallMode(!sc.ballMode);
  }
}, true);
