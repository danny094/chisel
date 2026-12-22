// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Object list of the shown version: the person can hide an object in the viewer (nothing changes in Blender,
// the agent sees it in scene_inspect) or delete it (a new step "Deleted by you", the step before brings it back).
import * as THREE from 'three';
import { $, api, fmtNum, hooks, showError, ui } from './core.js';
import { EYE, EYE_OFF } from './paint.js';
import { camera, controls, loadVersion, root } from './scene.js';
import { BIN } from './versions.js';

const CUBE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9"/></svg>';

const nameOf = (o) => o.userData?.name || o.name || '';

function topObjects() {  // the model's top-level objects that contain a mesh (a rig counts with its mesh)
  if (!root) return [];
  return root.children.filter((o) => {
    let mesh = false;
    o.traverse((c) => { if (c.isMesh) mesh = true; });
    return mesh;
  });
}

function trisOf(o) {
  let n = 0;
  o.traverse((c) => {
    if (!c.isMesh || !c.geometry) return;
    const g = c.geometry;
    n += (g.index ? g.index.count : g.attributes.position?.count || 0) / 3;
  });
  return Math.round(n);
}

export function applyHidden() {  // by name at any depth: a step may add the mesh under a rig
  if (!root) return;
  const hidden = new Set(ui.state?.hidden || []);
  root.traverse((o) => {  // touch only what this list hid, other modules (folders, paint) set visibility too
    if (o === root) return;
    if (hidden.has(nameOf(o))) { o.visible = false; o.userData.chiselHid = true; }
    else if (o.userData.chiselHid) { o.visible = true; delete o.userData.chiselHid; }
  });
}

function canDelete() {
  return !!ui.state && ui.viewing === ui.state.active && !ui.state.locked
    && (ui.state.mode === 'gui' || ui.state.mode === 'headless');
}

export function renderObjects() {
  const box = $('objects');
  if (!box) return;
  applyHidden();
  const list = topObjects();
  const hidden = new Set(ui.state?.hidden || []);
  $('objCount').textContent = list.length ? String(list.length) : '';
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = '<p class="muted vempty">Keine Objekte in dieser Vorschau.</p>';
    $('objTip').hidden = true;
    return;
  }
  const del = canDelete();
  const savedMasks = new Set(ui.state?.versions?.find(v => v.id === ui.viewing)?.preview_masks);
  for (const o of list) {
    const name = nameOf(o);
    const shown = !hidden.has(name);
    const row = document.createElement('div');
    row.className = 'objrow' + (shown ? '' : ' off');
    row.setAttribute('role', 'listitem');
    row.title = 'Klick: Ansicht auf dieses Objekt';
    const icon = document.createElement('span');
    icon.className = 'oicon';
    icon.innerHTML = CUBE;
    const label = document.createElement('span');
    label.className = 'oname';
    label.dataset.noi18n = '';
    label.textContent = name;
    const tris = document.createElement('span');
    tris.className = 'muted otris';
    tris.textContent = fmtNum(trisOf(o)) + ' △';
    const acts = document.createElement('span');
    acts.className = 'vacts';
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.innerHTML = shown ? EYE : EYE_OFF;
    eye.setAttribute('aria-pressed', String(shown));
    eye.setAttribute('aria-label', `Objekt „${name}“ ${shown ? 'ausblenden' : 'einblenden'}`);
    eye.title = shown ? 'Nur im Viewer ausblenden' : 'Wieder einblenden';
    eye.addEventListener('click', (e) => { e.stopPropagation(); setHidden(name, shown); });
    acts.append(eye);
    if (del && !savedMasks.has(name)) {
      const x = document.createElement('button');
      x.type = 'button';
      x.innerHTML = BIN;
      x.setAttribute('aria-label', `Objekt „${name}“ löschen`);
      x.title = 'Aus dem aktuellen Stand löschen (neuer Schritt)';
      x.addEventListener('click', (e) => { e.stopPropagation(); deleteObject(name); });
      acts.append(x);
    }
    row.append(icon, label, tris, acts);
    row.addEventListener('click', () => focusOn(o));
    box.append(row);
  }
  const tip = $('objTip');
  tip.hidden = del;
  tip.textContent = del ? '' : 'Löschen geht nur im aktuellen Schritt (●) und nicht im Full-Modus.';
}

async function setHidden(name, hide) {
  try {
    const res = await api('/api/objects/hide', { method: 'POST', body: JSON.stringify({ names: [name], hidden: hide }) });
    if (ui.state) ui.state.hidden = res.hidden;
    renderObjects();
    hooks.renderVersions?.();
  } catch (err) { showError(err.message); }
}

async function deleteObject(name) {
  if (!window.confirm(`„${name}“ löschen? Es entsteht ein neuer Schritt. Über den vorigen Schritt kommt es zurück.`)) return;
  try {
    const res = await api('/api/objects/delete', { method: 'POST', body: JSON.stringify({ names: [name], version: ui.viewing }) });
    if (res.version) loadVersion(res.version);
  } catch (err) { showError(err.message); }
}

hooks.renderObjects = renderObjects;

const box3 = new THREE.Box3();
function focusOn(o) {
  if (!o.visible) return;
  box3.setFromObject(o);
  if (box3.isEmpty()) return;
  const center = box3.getCenter(new THREE.Vector3());
  const radius = Math.max(box3.getSize(new THREE.Vector3()).length() / 2, 0.01);
  const dir = camera.position.clone().sub(controls.target).normalize();
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(dir, dist);
  controls.update();
}

(hooks.modelLoaded ||= []).push(renderObjects);
