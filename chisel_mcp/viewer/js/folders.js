// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { $, api, hooks, showError, ui } from './core.js';
import { startCreate } from './masks/bar.js';
import { maskRow } from './masks/rows.js';
import { applyMaskVisibility } from './masks/snap.js';
import { loadMasks, masksOf } from './masks/state.js';
import { raycaster, refreshSkinBounds } from './notes.js';
import { EYE, EYE_OFF, paint } from './paint.js';
import { camera, controls, fold, fovScale, frame, markerGeo, markerGroup, mk, renderer, root, toBlender, toThree } from './scene.js';
import { viewportMenu } from './viewport-menu.js';
import { expanded } from './versions.js';

// ------------------------------------------------- folders & origin (Full Mode)
// The person orders the model themself: right click on it -> "Origin setzen" creates a named folder whose
// point becomes the centre the view turns and zooms about (detail view). A folder chosen in the list takes new
// folders as subfolders; deleting a folder removes everything below it. Stored per project on the server.
export const folderById = (id) => fold.list.find((f) => f.id === id) || null;
export const childrenOf = (id) => fold.list.filter((f) => f.parent === id);
export function descendants(id) {
  const out = [];
  const todo = [id];
  while (todo.length) for (const c of childrenOf(todo.pop())) { out.push(c); todo.push(c.id); }
  return out;
}

export async function loadFolders() {
  try { fold.list = (await api('/api/folders')).folders || []; } catch { fold.list = []; }
  loadCollapsed();
  if (fold.sel && !folderById(fold.sel)) fold.sel = null;
  renderFolders();
  updateMarkers();
}

export const svgIcon = (d, size = 15) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICON_CHEV = svgIcon('<path d="M7 10l5 5 5-5"/>', 14);
export const ICON_FOLDER = svgIcon('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>');
export const ICON_FOLDER_OPEN = svgIcon('<path d="M3 17V7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v1"/><path d="M3 17l2.4-6.2A1.3 1.3 0 0 1 6.6 10H21l-2.6 7.6A2 2 0 0 1 16.5 19H5a2 2 0 0 1-2-2z"/>');
export const ICON_MESH = svgIcon('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>');

// a folder is hidden when it or one of its parents has its eye off
export function folderOff(f) {
  for (let x = f; x; x = folderById(x.parent)) if (fold.off.has(x.id)) return true;
  return false;
}

export function guides(row, depth) {
  for (let i = 0; i < depth; i++) {
    const g = document.createElement('span');
    g.className = 'guide';
    row.append(g);
  }
}

export function renderFolders() {
  const box = $('folders');
  box.replaceChildren();
  hooks.appendSculptParts?.(box);
  if (!fold.list.length && !box.childElementCount) {
    const p = document.createElement('div');
    p.className = 'lrow lempty';
    p.textContent = 'Noch keine Ordner – Rechtsklick aufs Modell → Origin setzen.';
    box.append(p);
    return;
  }
  const add = (f, depth) => {
    const kids = childrenOf(f.id);
    const open = !fold.collapsed.has(f.id);
    const row = document.createElement('div');
    row.className = 'lrow folder' + (f.id === fold.sel ? ' active' : '') + (folderOff(f) ? ' off' : '');
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-selected', String(f.id === fold.sel));
    row.setAttribute('aria-expanded', String(open));
    row.setAttribute('aria-level', String(depth + 1));
    row.tabIndex = 0;
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'eye';
    const shown = !fold.off.has(f.id);
    eye.innerHTML = shown ? EYE : EYE_OFF;
    eye.setAttribute('aria-pressed', String(shown));
    eye.setAttribute('aria-label', `Ordner „${f.name}“ ${shown ? 'ausblenden' : 'einblenden'}`);
    eye.addEventListener('click', (e) => { e.stopPropagation(); toggleFolderEye(f.id); });
    row.append(eye);
    guides(row, depth);
    const tog = document.createElement('button');
    tog.type = 'button';
    tog.className = 'chev';
    tog.innerHTML = ICON_CHEV;
    tog.setAttribute('aria-expanded', String(open));
    tog.setAttribute('aria-label', open ? `„${f.name}“ zuklappen` : `„${f.name}“ aufklappen`);
    tog.addEventListener('click', (e) => { e.stopPropagation(); toggleFolder(f.id); });
    const dot = document.createElement('span');
    dot.className = 'ficon';
    dot.innerHTML = open ? ICON_FOLDER_OPEN : ICON_FOLDER;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = f.name;
    name.dataset.noi18nText = '';
    const n = descendants(f.id).length;
    name.title = (n ? `${n} Unterordner · ` : '') + 'Doppelklick zum Umbenennen';
    name.addEventListener('dblclick', (e) => { e.stopPropagation(); renameFolder(f, name); });
    const ren = document.createElement('button');
    ren.type = 'button';
    ren.className = 'mini';
    ren.dataset.editAction = 'rename';
    ren.textContent = '✎';
    ren.setAttribute('aria-label', `Ordner „${f.name}“ umbenennen`);
    ren.addEventListener('click', (e) => { e.stopPropagation(); renameFolder(f, name); });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini';
    del.dataset.editAction = 'delete';
    del.textContent = '×';
    del.setAttribute('aria-label', `Ordner „${f.name}“ löschen`);
    del.addEventListener('click', (e) => { e.stopPropagation(); deleteFolder(f.id); });
    const addMask = document.createElement('button');
    addMask.type = 'button';
    addMask.className = 'mini';
    addMask.dataset.editAction = 'add';
    addMask.textContent = '+';
    addMask.title = 'Neue Maske: 4 Punkte auf die Oberfläche klicken';
    addMask.setAttribute('aria-label', `Neue Maske in „${f.name}“`);
    addMask.addEventListener('click', (e) => { e.stopPropagation(); startCreate(f.id); });
    row.append(tog, dot, name, addMask, ren, del);
    row.addEventListener('click', (e) => { if (e.detail < 2) selectFolder(f.id); });  // 2nd click of a double click renames
    row.addEventListener('keydown', (e) => {
      if (e.target !== row) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectFolder(f.id); }
      if (e.key === 'F2') { e.preventDefault(); renameFolder(f, name); }
      if ((e.key === 'ArrowLeft' && open) || (e.key === 'ArrowRight' && !open)) { e.preventDefault(); toggleFolder(f.id); }
    });
    box.append(row);
    if (!open) return;
    const masks = masksOf(f.id);
    for (const m of masks) box.append(maskRow(m, depth + 1));
    for (const c of kids) add(c, depth + 1);
    if (!kids.length && !masks.length) {  // an open, empty folder says so (+ makes a mask)
      const empty = document.createElement('div');
      empty.className = 'lrow lempty';
      const pad = document.createElement('span');
      pad.className = 'eyepad';
      empty.append(pad);
      guides(empty, depth + 1);
      const t = document.createElement('span');
      t.textContent = mk.creating?.folder === f.id ? 'neue Maske: 4 Punkte klicken …' : 'leer – + legt eine Maske an';
      empty.append(t);
      box.append(empty);
    }
  };
  for (const f of childrenOf(null)) add(f, 0);
}

// open/closed folders are a per-viewer convenience: kept in this browser, per project
export const collapsedKey = () => `chisel-folders-closed:${ui.state?.project || ''}`;
export const offKey = () => `chisel-folders-off:${ui.state?.project || ''}`;
export function loadCollapsed() {
  try { fold.collapsed = new Set(JSON.parse(localStorage.getItem(collapsedKey()) || '[]')); } catch { fold.collapsed = new Set(); }
  try { fold.off = new Set(JSON.parse(localStorage.getItem(offKey()) || '[]')); } catch { fold.off = new Set(); }
}
export function toggleFolderEye(id) {
  if (fold.off.has(id)) fold.off.delete(id); else fold.off.add(id);
  try { localStorage.setItem(offKey(), JSON.stringify([...fold.off])); } catch { /* storage blocked */ }
  renderFolders();
  updateMarkers();
  applyMaskVisibility();
}
export function toggleFolder(id) {
  if (fold.collapsed.has(id)) fold.collapsed.delete(id); else fold.collapsed.add(id);
  try { localStorage.setItem(collapsedKey(), JSON.stringify([...fold.collapsed])); } catch { /* storage blocked */ }
  renderFolders();
}

export function renameFolder(f, nameEl) {
  const input = document.createElement('input');
  input.className = 'rename';
  input.value = f.name;
  input.maxLength = 40;
  input.setAttribute('aria-label', 'Neuer Name');
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (!save || name === f.name) { renderFolders(); return; }
    try {
      await api(`/api/folders/${f.id}/rename`, { method: 'POST', body: JSON.stringify({ name }) });
      await loadFolders();
    } catch (err) { showError(err.message); renderFolders(); }
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}

export function selectFolder(id) {
  if (fold.sel === id) {  // a second click lets go: new folders go to the top level again
    fold.sel = null;
    renderFolders();
    updateMarkers();
    return;
  }
  fold.sel = id;
  fold.hidden = false;
  renderFolders();
  updateMarkers();
  focusOrigin(folderById(id));
}

export function modelRadius() {
  if (!root) return 1;
  const box = new THREE.Box3().setFromObject(root);
  return box.isEmpty() ? 1 : Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.01);
}

// glide the camera so the point is the centre; closer than the whole model (a detail view), same direction
// A free object's marker follows its pivot. A folder containing several parts
// keeps its own point unless one of those parts is the current target.
function displayOrigin(f) {
  const parts=masksOf(f.id);
  const current=parts.find(m=>m.id===mk.sel || (!mk.sel && m.id===mk.active && mk.objSel?.has(m.id)));
  const part=current || (parts.length===1 ? parts[0] : null);
  return part?.space && part.grouped && !part.mirror && part.object_origin || f.origin;
}

export function focusOrigin(f) {
  if (!f) return;
  const to = toThree(displayOrigin(f));
  const dir = camera.position.clone().sub(controls.target);
  const r = modelRadius();
  const dist = Math.min(dir.length(), Math.max(r * 0.45, 0.12));
  dir.normalize();
  fold.anim = { t0: performance.now(), dur: 450, fromT: controls.target.clone(), toT: to,
    fromC: camera.position.clone(), toC: to.clone().addScaledVector(dir, dist) };
}

export function stepFolderAnim() {
  const a = fold.anim;
  if (a) {
    const t = Math.min((performance.now() - a.t0) / a.dur, 1);
    const k = t * t * (3 - 2 * t);
    controls.target.lerpVectors(a.fromT, a.toT, k);
    camera.position.lerpVectors(a.fromC, a.toC, k);
    if (t >= 1) fold.anim = null;
  }
  if (markerGroup.visible) {  // the points keep the same size on screen
    for (const m of markerGroup.children) {
      const f=m.userData.folder;
      if (f) {
        const [x,y,z]=displayOrigin(f);
        m.position.set(x,z,-y);
      }
      m.scale.setScalar(camera.position.distanceTo(m.position) * fovScale() * (m.userData.sel ? 0.009 : 0.006));
    }
  }
}

export function updateMarkers() {
  markerGroup.clear();
  markerGroup.visible = ui.mode === 'full' && !fold.hidden;
  for (const f of fold.list) {
    if (folderOff(f)) continue;
    const sel = f.id === fold.sel;
    const m = new THREE.Mesh(markerGeo, new THREE.MeshBasicMaterial({ color: sel ? 0x7de3c2 : 0x8a8c92, depthTest: false,
      transparent: true, opacity: sel ? 1 : 0.7 }));
    m.renderOrder = 20;
    m.userData.folder=f;
    m.position.copy(toThree(displayOrigin(f)));
    m.userData.sel = sel;
    markerGroup.add(m);
  }
}

export function closeCtx() { $('ctxMenu').hidden = true; }

export async function deleteFolder(id) {
  const f = folderById(id);
  if (!f) return;
  const n = descendants(id).length;
  const ids = new Set([id, ...descendants(id).map((d) => d.id)]);
  if(mk.list.some(m=>m.space&&m.grouped&&ids.has(m.folder))){
    showError(window.chiselLang==='en'?'Move the mesh objects before removing their folder.':'Netzobjekte zuerst aus dem Ordner verschieben.');
    return;
  }
  const nm = mk.list.filter((m) => ids.has(m.folder)).length;
  const parts = [n ? `${n} Unterordner${n > 1 ? 'n' : ''}` : '', nm ? `${nm} Maske${nm > 1 ? 'n' : ''}` : ''].filter(Boolean);
  if (!window.confirm(`Ordner „${f.name}“${parts.length ? ` mit ${parts.join(' und ')}` : ''} löschen?`)) return;
  try {
    await api(`/api/folders/${id}`, { method: 'DELETE' });
    const parent = f.parent && folderById(f.parent) ? f.parent : null;
    if (fold.sel === id || descendants(id).some((d) => d.id === fold.sel)) fold.sel = parent;
    await loadFolders();
    await loadMasks();
    if (fold.sel) focusOrigin(folderById(fold.sel)); else frame(true);
  } catch (err) { showError(err.message); }
}

// right mouse: dragging pans as before, a click without moving opens the Origin menu
renderer.domElement.addEventListener('pointerdown', (e) => { if (e.button === 2) fold.rightDown = [e.clientX, e.clientY]; else closeCtx(); });
renderer.domElement.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (ui.mode !== 'full' || !root || paint.on) return;
  if (document.body.dataset.meshMode === 'edit') return;
  const d = fold.rightDown;
  if (d && Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 5) return;
  // Preserve the existing modified click / Retopo path. Plain object clicks
  // go through the same release gate as Edit and Sculpt, even on Firefox.
  if (objectView() && e.button === 2 && !(e.altKey || e.shiftKey || e.metaKey || e.ctrlKey)) return;
  openOrigin(e);
});

const objectView = () => document.body.classList.contains('object-studio') &&
  ui.mode === 'full' && root && !mk.rigging && !mk.sculpting && !paint.on;
viewportMenu(() => objectView() && !mk.objModal && !ui.placing && root, closeCtx, openOrigin);

function openOrigin(e) {
  const { rect, hit } = originHit(e);
  fold.point = hit ? toBlender(hit.point) : null;
  showOriginMenu(e, rect, hit);
}

function originHit(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  refreshSkinBounds();
  const hit = root.visible ? raycaster.intersectObject(root, true)[0] : null;
  return { rect, hit };
}

export function beginOriginAt(e) {
  if (!root || ui.mode !== 'full' || paint.on) return false;
  const { rect, hit } = originHit(e);
  if (!hit) return false;
  fold.point = toBlender(hit.point);
  const form = $('folderForm');
  openFolderForm(null);
  form.style.left = Math.max(0, Math.min(e.clientX - rect.left, rect.width - form.offsetWidth - 8)) + 'px';
  form.style.top = Math.max(0, Math.min(e.clientY - rect.top, rect.height - form.offsetHeight - 8)) + 'px';
  return true;
}

function showOriginMenu(e, rect, hit) {
  $('ctxSet').disabled = !hit;
  $('ctxSet').title = hit ? 'Ein eigener, oberster Ordner' : 'Direkt auf das Modell klicken';
  const parent = folderById(fold.sel);
  $('ctxSetChild').hidden = !parent;
  $('ctxSetChild').disabled = !hit;
  $('ctxSetChild').title = parent ? `Neuer Unterordner im rechts gewählten Ordner „${parent.name}“` : '';
  $('ctxToggle').disabled = !fold.sel;
  $('ctxToggle').textContent = fold.hidden ? 'Origin einblenden' : 'Origin ausblenden';
  $('ctxDelete').disabled = !fold.sel;
  const menu = $('ctxMenu');
  menu.hidden = false;
  menu.style.left = Math.min(e.clientX - rect.left, rect.width - 200) + 'px';
  menu.style.top = Math.min(e.clientY - rect.top, rect.height - 150) + 'px';
  (hit ? $('ctxSet') : $('ctxToggle')).focus();
}
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeCtx(); $('folderForm').hidden = true; } });

// two explicit ways: a folder of its own (top level) or a subfolder of the chosen one
export function openFolderForm(parentId) {
  closeCtx();
  fold.newParent = parentId;
  const form = $('folderForm');
  const menu = $('ctxMenu');
  form.hidden = false;
  form.style.left = menu.style.left;
  form.style.top = menu.style.top;
  const parent = folderById(parentId);
  $('folderParent').textContent = parent ? `Wird Unterordner von „${parent.name}“.` : 'Wird ein eigener, oberster Ordner.';
  $('folderErr').hidden = true;
  const input = $('folderName');
  input.value = window.chiselT ? window.chiselT('Neuer Ordner') : 'Neuer Ordner';
  input.focus();
  input.select();
}
$('ctxSet').addEventListener('click', () => openFolderForm(null));
$('ctxSetChild').addEventListener('click', () => openFolderForm(fold.sel));
$('folderCancel').addEventListener('click', () => { $('folderForm').hidden = true; });
$('folderForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('folderName').value.trim();
  const err = $('folderErr');
  if (!name || name.toLowerCase() === 'neuer ordner') {
    err.textContent = 'Bitte einen eigenen Namen vergeben, z. B. „Kopf“.';
    err.hidden = false;
    $('folderName').focus();
    return;
  }
  try {
    const f = await api('/api/folders', { method: 'POST', body: JSON.stringify({ name, origin: fold.point, parent: fold.newParent ?? null }) });
    $('folderForm').hidden = true;
    fold.sel = f.id;
    fold.hidden = false;
    await loadFolders();
    focusOrigin(f);
  } catch (error) {
    err.textContent = error.message;
    err.hidden = false;
  }
});
$('ctxToggle').addEventListener('click', () => {
  closeCtx();
  fold.hidden = !fold.hidden;
  updateMarkers();
  if (fold.hidden) frame(true); else focusOrigin(folderById(fold.sel));
});
$('ctxDelete').addEventListener('click', () => { closeCtx(); if (fold.sel) deleteFolder(fold.sel); });

// the main mesh is a layer too: hide it, or see through it (0-100 %)
export function applyMeshOpacity() {
  if (!root) return;
  root.visible = fold.meshOn;
  mk.visDirty = true;
  const op = fold.opacity * (mk.xray ? 0.25 : 1);
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      m.transparent = op < 0.999 || m.userData.wasTransparent === true;
      m.opacity = op;
      m.depthWrite = op >= 0.999;
      m.needsUpdate = true;
    }
  });
}
export function setMainEye() {
  const b = $('mainEye');
  b.setAttribute('aria-pressed', String(fold.meshOn));
  b.innerHTML = fold.meshOn ? EYE : EYE_OFF;
  $('mainRow').classList.toggle('off', !fold.meshOn);
}
$('mainIcon').innerHTML = ICON_MESH;
$('mainEye').addEventListener('click', () => { fold.meshOn = !fold.meshOn; setMainEye(); applyMeshOpacity(); });
$('mainOpacity').addEventListener('input', (e) => {
  fold.opacity = Number(e.target.value) / 100;
  $('mainOpacityVal').textContent = `${e.target.value} %`;
  applyMeshOpacity();
});
setMainEye();

hooks.applyMeshOpacity = applyMeshOpacity;
