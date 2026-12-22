// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { assigned, pictureUrl, syncBackground } from './reference-background.js';
import { $, api, isTyping, showError, ui } from './core.js';
import { camera, controls, scene, toThree } from './scene.js';
import { refresh } from './state.js';
import { openRefParts } from './refparts.js';

// ------------------------------------------------------------ references
export const REF_NORMAL = { front: [0, -1, 0], back: [0, 1, 0], side: [1, 0, 0], left: [-1, 0, 0], top: [0, 0, 1] };
export const REF_NAMES = { front: 'Vorne', back: 'Hinten', side: 'Rechts', left: 'Links', top: 'Oben' };
export const refPlanes = new Map();
export const texLoader = new THREE.TextureLoader();
export let pendingRef = null;

export function syncRefPlanes() {
  const refs = (ui.state?.references || []).filter((r) => r.view && r.placement && !assigned(r.id));
  for (const [id, plane] of refPlanes) {
    if (!refs.find((r) => r.id === id)) { scene.remove(plane); plane.geometry.dispose(); plane.material.map?.dispose(); plane.material.dispose(); refPlanes.delete(id); }
  }
  for (const r of refs) {
    if (refPlanes.has(r.id)) continue;
    const aspect = r.width / Math.max(r.height, 1);
    const size = r.placement.size;
    const w = aspect >= 1 ? size : size * aspect;
    const h = aspect >= 1 ? size / aspect : size;
    const tex = texLoader.load(pictureUrl(r));
    tex.colorSpace = THREE.SRGBColorSpace;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
    const normal = toThree(REF_NORMAL[r.view]);
    plane.position.copy(toThree(r.placement.location));
    plane.up.copy(r.view === 'top' ? toThree([0, 1, 0]) : new THREE.Vector3(0, 1, 0));
    plane.lookAt(plane.position.clone().add(normal));
    plane.renderOrder = -1;
    plane.userData.normal = normal;
    plane.visible = false;
    scene.add(plane);
    refPlanes.set(r.id, plane);
  }
}
export const viewDir = new THREE.Vector3();
export function updateRefPlanes() {
  if (!refPlanes.size) return;
  viewDir.copy(camera.position).sub(controls.target).normalize();
  const on = $('refOverlay').checked;
  for (const plane of refPlanes.values()) plane.visible = on && viewDir.dot(plane.userData.normal) > 0.985;
}

export function renderRefs() {
  syncBackground(ui.state);
  const box = $('refs');
  const refs = ui.state?.references || [];
  box.innerHTML = refs.length ? '' : '<p class="muted" style="margin:0">Noch keine Referenzen.</p>';
  for (const r of refs) {
    const row = document.createElement('div');
    row.className = 'ref';
    const link = document.createElement('a');
    link.href = pictureUrl(r);
    link.target = '_blank';
    link.rel = 'noopener';
    link.style.backgroundImage = `url("${link.href}")`;
    link.setAttribute('aria-label', `Referenz ${r.id} groß öffnen`);
    const body = document.createElement('span');
    body.dataset.noi18n = "";
    body.textContent = r.comment;
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = [r.id, r.view ? REF_NAMES[r.view] : 'ohne Ansicht', r.author === 'agent' ? 'vom Agenten' : null]
      .filter(Boolean).join(' · ');
    body.append(meta);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'del';
    del.textContent = '×';
    del.setAttribute('aria-label', `Referenz ${r.id} löschen`);
    del.addEventListener('click', async () => {
      try { await api(`/api/references/${r.id}`, { method: 'DELETE' }); await refresh(); } catch (err) { showError(err.message); }
    });
    const parts = document.createElement('button');
    parts.type = 'button';
    parts.className = 'btn btn-small refparts' + (r.parts ? ' has' : '');
    parts.textContent = r.parts ? `Teile (${r.parts.parts?.length || 0})` : 'Teile';
    parts.title = r.parts ? 'Im Bild markierte Teile ansehen und korrigieren' : 'Kopf, Hände, Beine … im Bild markieren';
    parts.addEventListener('click', () => openRefParts(r));
    row.append(link, body, parts, del);  // outside the comment: that one is never translated
    box.append(row);
  }
  syncRefPlanes();
}

export function setPendingRef(file) {
  if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) { showError('Nur PNG, JPEG oder WebP'); return; }
  if (file.size > 12 * 1024 * 1024) { showError('Bild ist größer als 12 MB'); return; }
  const reader = new FileReader();
  reader.onload = () => {
    pendingRef = reader.result;
    $('refPreview').src = pendingRef;
    $('refPreview').hidden = false;
    $('refDropText').hidden = true;
    $('refSubmit').disabled = false;
  };
  reader.readAsDataURL(file);
}
export function clearPendingRef() {
  pendingRef = null;
  $('refPreview').hidden = true;
  $('refDropText').hidden = false;
  $('refSubmit').disabled = true;
  $('refComment').value = '';
  $('refFile').value = '';
}
$('refFile').addEventListener('change', (e) => setPendingRef(e.target.files[0]));
export const drop = $('refDrop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); setPendingRef(e.dataTransfer.files[0]); });
document.addEventListener('paste', (e) => {
  if (e.defaultPrevented || isTyping(e.target) || e.target?.isContentEditable) return;
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (item) { e.preventDefault(); setPendingRef(item.getAsFile()); $('refComment').focus(); }
});
$('refForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!pendingRef) return;
  const btn = $('refSubmit');
  btn.disabled = true;
  btn.textContent = 'Lädt …';
  try {
    await api('/api/references', { method: 'POST', body: JSON.stringify({ data: pendingRef, comment: $('refComment').value, view: $('refView').value }) });
    clearPendingRef();
    await refresh();
  } catch (err) { showError(err.message); btn.disabled = false; }
  btn.textContent = 'Hinzufügen';
});
