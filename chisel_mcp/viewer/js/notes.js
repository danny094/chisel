// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { $, api, showError, ui } from './core.js';
import { finishPaint, paint } from './paint.js';
import { camera, renderer, root, toBlender, vp } from './scene.js';
import { refresh } from './state.js';

// ------------------------------------------------------------ picking
// three keeps a skinned mesh's bounds from the pose it was first measured in; raycasts outside that box are
// dropped (clicks above the knees missed), so measure again in the pose shown now
export function refreshSkinBounds() {
  root?.traverse((o) => { if (o.isSkinnedMesh) { o.computeBoundingBox(); o.computeBoundingSphere(); } });
}
export const raycaster = new THREE.Raycaster();
export let down = null;
renderer.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!ui.placing || !root || !down) return;
  if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  refreshSkinBounds();
  const hit = raycaster.intersectObject(root, true)[0];
  if (!hit) { showError('Kein Treffer. Klicke direkt auf das Modell.'); return; }
  ui.pendingPoint = toBlender(hit.point);
  const form = $('noteForm');
  form.hidden = false;
  form.style.left = Math.min(e.clientX - rect.left + 16, rect.width - 280) + 'px';
  form.style.top = Math.min(e.clientY - rect.top - 10, rect.height - 180) + 'px';
  $('noteText').value = '';
  $('noteText').focus();
});

export function setPlacing(on) {
  if (on && paint.on) finishPaint();
  ui.placing = on;
  $('placeNote').setAttribute('aria-pressed', String(on));
  $('placeHint').hidden = !on;
  vp.classList.toggle('placing', on);
  if (!on) $('noteForm').hidden = true;
}
$('placeNote').addEventListener('click', () => setPlacing(!ui.placing));
$('noteCancel').addEventListener('click', () => setPlacing(false));
$('noteForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('noteText').value.trim();
  if (!text) return;
  try {
    await api('/api/annotations', { method: 'POST', body: JSON.stringify({ text, point: ui.pendingPoint, version: ui.viewing }) });
    setPlacing(false);
    await refresh();
  } catch (err) { showError(err.message); }
});
