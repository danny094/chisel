// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { $, api, fmtNum, hooks, showError, ui } from './core.js';
import { down, raycaster, refreshSkinBounds, setPlacing } from './notes.js';
import { showInfo } from './projects.js';
import { drop } from './references.js';
import { camera, clips, controls, frame, grid, key, materials, renderer, root, scene, selectClip, setPlaying, stopAnimation, toBlender, toThree, vp } from './scene.js';
import { refresh } from './state.js';

// ------------------------------------------------------------ paint mode
// The person names parts by painting them on layers (own names, like image-editor layers). The model is shown
// in its rest pose, so painted points match Blender's base mesh; every stroke is stored at once, "Fertig" makes
// one checkpoint. Hit tests run on a plain rest-pose copy with a BVH (three-mesh-bvh), so brush and orbit stay
// fluid on 200k-triangle characters.
export const PALETTE = ['#E5534B', '#4B8BF5', '#6CC644', '#E8A47C', '#B37FEB', '#F2C94C', '#3FC1C9', '#F06292',
  '#8D6E63', '#9CCC65', '#FF8A65', '#7986CB'];
export let bvh = null;
import('three-mesh-bvh').then((m) => { bvh = m; }).catch(() => { /* falls back to plain raycasts */ });

export const paint = {
  on: false, tool: 'brush', layer: null, radius: 0.03, mirror: false, crease: 25, shapeOnly: false,
  order: [],          // layer names; a vertex stores the index into this list
  layers: new Map(),  // name -> {color, faces, hidden}
  counts: new Map(),  // object -> [{name, faces}] as the server reported them
  meshes: [], stroke: null, busy: false, cursor: null, savedButtons: null, dirty: new Set(),
};
export const sanitizeName = (n) => n.replace(/\s/g, '_').replace(/[[\].:/]/g, '');
export const nextColor = () => PALETTE.find((c) => ![...paint.layers.values()].some((l) => l.color === c))
  || PALETTE[paint.layers.size % PALETTE.length];

export function ensureLayer(name, color) {
  if (!paint.layers.has(name)) {
    paint.layers.set(name, { color: color || nextColor(), faces: 0, hidden: false });
    paint.order.push(name);
  } else if (color) paint.layers.get(name).color = color;
  return paint.order.indexOf(name);
}

export function prepareMeshes() {
  disposeOverlays();
  paint.meshes = [];
  if (!root) return;
  stopAnimation();
  setPlaying(false);
  root.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); });
  root.updateMatrixWorld(true);
  refreshSkinBounds();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    const pos = g.attributes.position;
    const nv = pos.count;
    const vw = new Float32Array(nv * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < nv; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      vw[i * 3] = v.x; vw[i * 3 + 1] = v.y; vw[i * 3 + 2] = v.z;
    }
    // see-through layer colors on a rest-pose copy of the surface; it is also what the brush hit-tests.
    // Every triangle gets its own three corners: a part then covers exactly its faces (no colors blending across
    // a border, no neighbour overwriting it), and triangle t here is triangle t of the model = Blender's order.
    const T = Math.floor((g.index ? g.index.count : nv) / 3);
    const n = T * 3;
    const world = new Float32Array(n * 3);
    const tnormal = new Float32Array(T * 3);
    for (let k = 0; k < n; k++) {
      const s = g.index ? g.index.getX(k) : k;
      world[k * 3] = vw[s * 3]; world[k * 3 + 1] = vw[s * 3 + 1]; world[k * 3 + 2] = vw[s * 3 + 2];
    }
    for (let t = 0; t < T; t++) {
      const a = t * 9;
      const ux = world[a + 3] - world[a]; const uy = world[a + 4] - world[a + 1]; const uz = world[a + 5] - world[a + 2];
      const wx = world[a + 6] - world[a]; const wy = world[a + 7] - world[a + 1]; const wz = world[a + 8] - world[a + 2];
      const nx = uy * wz - uz * wy; const ny = uz * wx - ux * wz; const nz = ux * wy - uy * wx;
      const l = Math.hypot(nx, ny, nz) || 1;
      tnormal[t * 3] = nx / l; tnormal[t * 3 + 1] = ny / l; tnormal[t * 3 + 2] = nz / l;
    }
    const og = new THREE.BufferGeometry();
    og.setAttribute('position', new THREE.BufferAttribute(world, 3));
    const ident = new Uint32Array(n);
    for (let k = 0; k < n; k++) ident[k] = k;
    og.setIndex(new THREE.BufferAttribute(ident, 1));  // filtered when layers are hidden
    og.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    og.computeBoundingSphere();
    if (bvh) { og.computeBoundsTree = bvh.computeBoundsTree; og.computeBoundsTree(); }
    const overlay = new THREE.Mesh(og, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    overlay.renderOrder = 5;
    if (bvh) overlay.raycast = bvh.acceleratedRaycast;
    scene.add(overlay);
    const step = Math.max(1, Math.floor(T / 3000));
    let sum = 0; let cnt = 0;
    for (let t = 0; t < T; t += step) {
      const a = t * 9;
      sum += Math.hypot(world[a] - world[a + 3], world[a + 1] - world[a + 4], world[a + 2] - world[a + 5]);
      cnt++;
    }
    const m = { mesh: o, overlay, world, n, T, tnormal, edge: cnt ? sum / cnt : 0.01, grid: null, hidden: false,
      vlabel: new Int16Array(n).fill(-1), baseIndex: g.index ? g.index.array.slice() : null,
      names: [o.name, o.parent?.name].filter(Boolean), label: objectLabel(o), lo: n, hi: -1 };
    overlay.userData.paint = m;
    paint.meshes.push(m);
  });
}

// glTF turns one Blender object with several materials into a group of meshes named after the mesh data
// (geometry_0001, geometry_0001_1 …); the person knows the object by its Blender name, which the group carries
export function objectLabel(o) {
  const p = o.parent;
  const sibs = p ? p.children.filter((c) => c.isMesh) : [];
  if (p && !p.isScene && sibs.length > 1 && sibs.every((c) => c.name.startsWith(sibs[0].name))) return p.name;
  return o.name;
}

export function disposeOverlays() {
  for (const m of paint.meshes) {
    scene.remove(m.overlay);
    m.overlay.geometry.boundsTree = null;
    m.overlay.geometry.dispose();
    m.overlay.material.dispose();
    if (m.baseIndex) { m.mesh.geometry.index.array.set(m.baseIndex); m.mesh.geometry.setDrawRange(0, Infinity); m.mesh.geometry.index.needsUpdate = true; }
    m.mesh.visible = true;
  }
}

// one spatial hash per mesh (cell = 1.5 edges): brush dabs and face centers only look at nearby vertices
export const cellKey = (x, y, z) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) | 0;
export function gridOf(m) {
  if (m.grid) return m.grid;
  const h = Math.max(m.edge * 1.5, 1e-4);
  const cells = new Map();
  const w = m.world;
  for (let i = 0; i < m.n; i++) {
    const k = cellKey(Math.floor(w[i * 3] / h), Math.floor(w[i * 3 + 1] / h), Math.floor(w[i * 3 + 2] / h));
    let list = cells.get(k);
    if (!list) cells.set(k, list = []);
    list.push(i);
  }
  m.grid = { h, cells };
  return m.grid;
}
export function eachNear(m, p, r, fn) {
  const { h, cells } = gridOf(m);
  const r2 = r * r;
  const w = m.world;
  const x0 = Math.floor((p.x - r) / h); const x1 = Math.floor((p.x + r) / h);
  const y0 = Math.floor((p.y - r) / h); const y1 = Math.floor((p.y + r) / h);
  const z0 = Math.floor((p.z - r) / h); const z1 = Math.floor((p.z + r) / h);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
    const list = cells.get(cellKey(x, y, z));
    if (!list) continue;
    for (const i of list) {
      const dx = w[i * 3] - p.x; const dy = w[i * 3 + 1] - p.y; const dz = w[i * 3 + 2] - p.z;
      if (dx * dx + dy * dy + dz * dz <= r2) fn(i);
    }
  }
}

export const rgbaCache = new Map();
export function rgbaOf(id) {
  if (id < 0) return null;
  const layer = paint.layers.get(paint.order[id]);
  if (!layer || layer.hidden) return null;
  const key = layer.color;
  if (!rgbaCache.has(key)) { const c = new THREE.Color(key); rgbaCache.set(key, [c.r, c.g, c.b, 0.6]); }
  return rgbaCache.get(key);
}
export function setV(m, i, id) {
  m.vlabel[i] = id;
  const a = m.overlay.geometry.attributes.color.array;
  const c = rgbaOf(id);
  if (c) { a[i * 4] = c[0]; a[i * 4 + 1] = c[1]; a[i * 4 + 2] = c[2]; a[i * 4 + 3] = c[3]; } else a[i * 4 + 3] = 0;
  if (i < m.lo) m.lo = i;
  if (i > m.hi) m.hi = i;
  paint.dirty.add(m);
}
export function setT(m, t, id) {  // one whole triangle (its three own corners)
  setV(m, t * 3, id); setV(m, t * 3 + 1, id); setV(m, t * 3 + 2, id);
}
export function recolorAll() {
  rgbaCache.clear();
  for (const m of paint.meshes) {
    for (let i = 0; i < m.n; i++) setV(m, i, m.vlabel[i]);
  }
}
export function flushColors() {  // once per frame: upload only the changed part of the color buffer
  for (const m of paint.dirty) {
    const attr = m.overlay.geometry.attributes.color;
    attr.clearUpdateRanges?.();
    attr.addUpdateRange?.(m.lo * 4, (m.hi - m.lo + 1) * 4);
    attr.needsUpdate = true;
    m.lo = m.n; m.hi = -1;
  }
  paint.dirty.clear();
}

// hidden layers drop their triangles from the model and from the hit test, so you can paint what is under them
export function applyHidden(force = false) {
  const hiddenIds = new Set(paint.order.map((n, i) => (paint.layers.get(n)?.hidden ? i : -1)).filter((i) => i >= 0));
  const sig = [...hiddenIds].join(',');
  for (const m of paint.meshes) {
    m.mesh.visible = m.overlay.visible = !m.hidden;
    if (!m.baseIndex || (!force && m.hiddenSig === sig)) continue;
    if (m.hiddenSig === undefined && !sig) { m.hiddenSig = sig; continue; }
    m.hiddenSig = sig;
    const src = m.baseIndex;
    const out = m.mesh.geometry.index.array;
    const ov = new Uint32Array(m.n);
    let k = 0;
    for (let t = 0; t < m.T; t++) {  // triangle t of the model is triangle t of the overlay
      if (hiddenIds.size && hiddenIds.has(m.vlabel[t * 3])) continue;
      out[k] = src[t * 3]; out[k + 1] = src[t * 3 + 1]; out[k + 2] = src[t * 3 + 2];
      ov[k] = t * 3; ov[k + 1] = t * 3 + 1; ov[k + 2] = t * 3 + 2;
      k += 3;
    }
    m.mesh.geometry.index.needsUpdate = true;
    m.mesh.geometry.setDrawRange(0, k);
    // the overlay (and its BVH for the brush) only keeps the visible triangles
    const g = m.overlay.geometry;
    g.boundsTree = null;
    g.setIndex(new THREE.BufferAttribute(ov.slice(0, k), 1));
    if (bvh) { g.computeBoundsTree = bvh.computeBoundsTree; g.computeBoundsTree(); }
  }
}
(function paintLoop() {  // upload changed layer colors once per frame
  if (paint.dirty.size) flushColors();
  requestAnimationFrame(paintLoop);
}());
controls.mouseButtons.MIDDLE = THREE.MOUSE.ROTATE;  // like Blender: middle mouse turns the view
controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;

export function colorCenters(m, centers, id) {  // fallback when the exact triangle list does not fit (older checkpoint)
  const r = m.edge * 0.9;
  for (const c of centers) eachNear(m, toThree(c), r, (i) => setV(m, i, id));
}

export function u16(b64) {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Uint16Array(bytes.buffer);
}

// the stored part of every triangle, exactly (Blender sends them in the order the model file has them);
// false if this model file does not match (e.g. an older checkpoint is shown): then the old way is used
export function applyTris(item) {
  const groups = item.tris;
  const ms = meshesFor(item.object);
  if (!groups || !item.names || ms.length !== groups.length) return false;
  for (let k = 0; k < ms.length; k++) {
    const m = ms[k]; const gr = groups[k];
    if (m.T !== gr.count) return false;
    const probes = [0, Math.floor(gr.count / 2), gr.count - 1];
    for (let j = 0; j < 3; j++) {
      const a = probes[j] * 9; const w = m.world;
      const c = new THREE.Vector3((w[a] + w[a + 3] + w[a + 6]) / 3, (w[a + 1] + w[a + 4] + w[a + 7]) / 3, (w[a + 2] + w[a + 5] + w[a + 8]) / 3);
      if (c.distanceTo(toThree(gr.check[j])) > Math.max(1e-3, m.edge * 0.05)) return false;
    }
  }
  const colors = new Map((item.parts || []).map((p) => [p.name, p.color]));
  const ids = item.names.map((nm) => ensureLayer(nm, paint.layers.get(nm)?.color || colors.get(nm)));
  for (let k = 0; k < ms.length; k++) {
    const m = ms[k]; const lab = u16(groups[k].labels);
    for (let t = 0; t < m.T; t++) setT(m, t, lab[t] ? ids[lab[t] - 1] : -1);
  }
  return true;
}

// glTF splits one Blender object into one mesh per material (geometry_0001, _1, _2 …) under the same parent,
// so a saved part has to be drawn on every one of them, not only the first
export function meshesFor(name) {
  const s = sanitizeName(name);
  const hits = paint.meshes.filter((m) => m.names.includes(name) || m.names.includes(s));
  return hits.length ? hits : paint.meshes.filter((m) => m.names.some((x) => x.startsWith(s + '_')));
}

export async function loadPaintState() {
  const data = await api('/api/parts');
  for (const m of paint.meshes) { m.vlabel.fill(-1); m.overlay.geometry.attributes.color.array.fill(0); m.lo = 0; m.hi = m.n - 1; paint.dirty.add(m); }
  paint.counts.clear();
  for (const item of data.objects) {
    const ms = meshesFor(item.object);
    paint.counts.set(item.object, item.parts);
    for (const p of item.parts) ensureLayer(p.name, paint.layers.get(p.name)?.color || p.color);
    if (applyTris(item)) continue;
    for (const p of item.parts) {
      const id = paint.order.indexOf(p.name);
      if (item.centers?.[p.name]) for (const m of ms) colorCenters(m, item.centers[p.name], id);
    }
  }
  sumCounts();
  if (!paint.layer || !paint.layers.has(paint.layer)) paint.layer = paint.order[0] || null;
  recolorAll();
  applyHidden(true);
  renderLayers();
}

export function sumCounts() {
  for (const l of paint.layers.values()) l.faces = 0;
  for (const parts of paint.counts.values()) for (const p of parts) if (paint.layers.has(p.name)) paint.layers.get(p.name).faces += p.faces;
}

export function newLayer() {
  let i = paint.layers.size + 1;
  while (paint.layers.has(`${window.chiselT ? window.chiselT('Ebene') : 'Ebene'} ${i}`)) i++;
  const name = `${window.chiselT ? window.chiselT('Ebene') : 'Ebene'} ${i}`;
  ensureLayer(name);
  paint.layer = name;
  if (paint.tool === 'erase') setPaintTool('brush');
  renderLayers(name);
}

export async function renameLayer(old, name) {
  name = name.trim().slice(0, 40);
  if (!name || name === old) { renderLayers(); return; }
  const layer = paint.layers.get(old);
  if (layer.faces) {
    try { await api('/api/parts/label', { method: 'POST', body: JSON.stringify({ old, new: name }) }); } catch (err) { paintStatus(err.message, true); renderLayers(); return; }
  }
  if (paint.layers.has(name)) {  // merged into an existing layer
    await loadPaintState();
  } else {
    paint.layers.delete(old);
    paint.layers.set(name, layer);
    paint.order[paint.order.indexOf(old)] = name;
    for (const parts of paint.counts.values()) for (const p of parts) if (p.name === old) p.name = name;
  }
  if (paint.layer === old) paint.layer = name;
  renderLayers();
  updateCursor();
}

export async function recolorLayer(name, color) {
  const layer = paint.layers.get(name);
  layer.color = color;
  recolorAll();
  renderLayers();
  updateCursor();
  if (layer.faces) api('/api/parts/label', { method: 'POST', body: JSON.stringify({ old: name, color }) }).catch((err) => paintStatus(err.message, true));
}

export async function deleteLayer(name) {
  const layer = paint.layers.get(name);
  if (layer.faces && !window.confirm(`Ebene „${name}“ mit ${fmtNum(layer.faces)} Flächen löschen?`)) return;
  try {
    if (layer.faces) await api('/api/parts/label', { method: 'POST', body: JSON.stringify({ old: name, delete: true }) });
    const id = paint.order.indexOf(name);
    paint.layers.delete(name);
    paint.order.splice(id, 1);
    for (const m of paint.meshes) for (let i = 0; i < m.n; i++) {  // indices after the removed layer shift down
      const v = m.vlabel[i];
      if (v === id) m.vlabel[i] = -1; else if (v > id) m.vlabel[i] = v - 1;
    }
    for (const [obj, parts] of paint.counts) paint.counts.set(obj, parts.filter((p) => p.name !== name));
    if (paint.layer === name) paint.layer = paint.order[0] || null;
    recolorAll();
    applyHidden(true);
    renderLayers();
    paintStatus(`Ebene „${name}“ gelöscht`);
  } catch (err) { paintStatus(err.message, true); }
}

export const EYE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
export const EYE_OFF = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/></svg>';

export function eyeButton(hidden, label, onToggle) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'eye';
  b.innerHTML = hidden ? EYE_OFF : EYE;
  b.setAttribute('aria-pressed', String(!hidden));
  b.setAttribute('aria-label', `${label} ${hidden ? 'einblenden' : 'ausblenden'}`);
  b.title = hidden ? 'Einblenden' : 'Ausblenden';
  b.addEventListener('click', (e) => { e.stopPropagation(); onToggle(); });
  return b;
}

export function renderLayers(editName = null) {
  let focusAfter = null;
  const box = $('paintLayers');
  box.innerHTML = '';
  if (!paint.order.length) {
    box.innerHTML = '<p class="muted tip">Noch keine Ebene. Mit <b>+ Ebene</b> anlegen und benennen, z. B. Helm, Tür, Dach.</p>';
  }
  for (const name of [...paint.order].reverse()) {  // newest on top, like layer panels
    const layer = paint.layers.get(name);
    const row = document.createElement('div');
    row.className = 'layer' + (name === paint.layer && paint.tool !== 'erase' ? ' active' : '') + (layer.hidden ? ' off' : '');
    row.style.setProperty('--c', layer.color);
    row.addEventListener('click', () => { paint.layer = name; if (paint.tool === 'erase') setPaintTool('brush'); else renderLayers(); updateCursor(); });
    const eye = eyeButton(layer.hidden, `Ebene ${name}`, () => { layer.hidden = !layer.hidden; recolorAll(); applyHidden(); renderLayers(); });
    const swatch = document.createElement('input');
    swatch.type = 'color';
    swatch.value = layer.color.toLowerCase();
    swatch.setAttribute('aria-label', `Farbe von ${name}`);
    swatch.addEventListener('click', (e) => e.stopPropagation());
    swatch.addEventListener('change', (e) => recolorLayer(name, e.target.value));
    let label;
    if (editName === name) {
      label = document.createElement('input');
      label.value = name;
      label.maxLength = 40;
      label.className = 'rename';
      label.setAttribute('aria-label', 'Name der Ebene');
      label.addEventListener('click', (e) => e.stopPropagation());
      label.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); label.blur(); }
        if (e.key === 'Escape') { label.value = name; label.blur(); }
      });
      label.addEventListener('blur', () => renameLayer(name, label.value), { once: true });
      focusAfter = label;
    } else {
      label = document.createElement('span');
      label.className = 'name';
      label.textContent = name;
      label.title = 'Doppelklick zum Umbenennen';
      label.addEventListener('dblclick', (e) => { e.stopPropagation(); renderLayers(name); });
    }
    const count = document.createElement('small');
    count.textContent = layer.faces ? fmtNum(layer.faces) : '';
    const ren = document.createElement('button');
    ren.type = 'button';
    ren.className = 'mini';
    ren.textContent = '✎';
    ren.title = 'Umbenennen';
    ren.setAttribute('aria-label', `${name} umbenennen`);
    ren.addEventListener('click', (e) => { e.stopPropagation(); renderLayers(name); });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini';
    del.textContent = '×';
    del.title = 'Ebene löschen';
    del.setAttribute('aria-label', `Ebene ${name} löschen`);
    del.addEventListener('click', (e) => { e.stopPropagation(); deleteLayer(name); });
    row.append(eye, swatch, label, count, ren, del);
    box.append(row);
  }
  if (focusAfter) { focusAfter.focus(); focusAfter.select(); }
  const objs = $('paintObjects');
  objs.innerHTML = '';
  const groups = new Map();  // one row per Blender object, however many material pieces it has
  for (const m of paint.meshes) { if (!groups.has(m.label)) groups.set(m.label, []); groups.get(m.label).push(m); }
  $('paintObjectsWrap').hidden = groups.size < 2;
  for (const [name, ms] of groups) {
    const hidden = ms.every((m) => m.hidden);
    const row = document.createElement('div');
    row.className = 'layer obj' + (hidden ? ' off' : '');
    const eye = eyeButton(hidden, name, () => { for (const m of ms) m.hidden = !hidden; applyHidden(); renderLayers(); });
    const label = document.createElement('span');
    label.className = 'name';
    label.textContent = name;
    row.append(eye, label);
    objs.append(row);
  }
}

export function setPaintTool(tool) {
  paint.tool = tool;
  $('paintTools').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
  $('sizeRow').hidden = tool === 'fill';
  $('tolRow').hidden = tool !== 'fill';
  $('paintTip').textContent = tool === 'fill'
    ? 'Klick auf ein Teil füllt es bis zum nächsten Farbwechsel oder Knick der Form oder bis zu einer anderen Ebene. Gleiches Muster auf beiden Seiten: „Farbe ignorieren“.'
    : tool === 'erase' ? 'Linke Maus entfernt Markierungen.'
      : 'Linke Maus malt. Tipp: erst die Grenze malen, dann innen füllen.';
  renderLayers();
  updateCursor();
}

export function updateCursor() {
  if (!paint.cursor) return;
  paint.cursor.scale.setScalar(paint.tool === 'fill' ? Math.max(paint.radius * 0.3, 0.006) : paint.radius);
  paint.cursor.material.color.set(paint.tool === 'erase' || !paint.layer ? '#ffffff' : paint.layers.get(paint.layer).color);
}

export async function setPaintMode(on) {
  if (on === paint.on) return;
  if (on) {
    if (!root) { showError('Noch kein Modell geladen'); return; }
    if (ui.state?.locked) { showError('Erst Full Mode beenden'); return; }
    if (ui.viewing !== ui.state?.active) { showError('Markieren geht nur auf der aktuellen Version'); return; }
    setPlacing(false);
    paint.on = true;
    prepareMeshes();
    paint.savedButtons = { ...controls.mouseButtons };
    controls.mouseButtons.LEFT = null;
    controls.mouseButtons.MIDDLE = THREE.MOUSE.ROTATE;
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
    paint.cursor = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, depthTest: false }));
    paint.cursor.renderOrder = 10;
    paint.cursor.visible = false;
    paint.cursor.raycast = () => {};
    scene.add(paint.cursor);
    vp.classList.add('painting');
    $('paintPanel').hidden = false;
    $('paintBtn').setAttribute('aria-pressed', 'true');
    paintStatus('');
    setPaintTool(paint.tool);
    try { await loadPaintState(); } catch (err) { paintStatus(err.message, true); }
    if (!paint.order.length) newLayer();
  } else {
    paint.on = false;
    paint.stroke = null;
    if (paint.savedButtons) Object.assign(controls.mouseButtons, paint.savedButtons);
    if (paint.cursor) { scene.remove(paint.cursor); paint.cursor.geometry.dispose(); paint.cursor.material.dispose(); paint.cursor = null; }
    vp.classList.remove('painting');
    $('paintPanel').hidden = true;
    $('paintBtn').setAttribute('aria-pressed', 'false');
    disposeOverlays();
    paint.meshes = [];
    refreshSkinBounds();
    if (clips.length) selectClip(Number($('clip').value) || 0);
  }
}

export function hitAt(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  raycaster.firstHitOnly = true;
  const targets = paint.meshes.filter((m) => !m.hidden).map((m) => m.overlay);
  const hit = raycaster.intersectObjects(targets, false)[0];
  raycaster.firstHitOnly = false;
  return hit ? { point: hit.point.clone(), m: hit.object.userData.paint,
    normal: hit.face ? hit.face.normal.clone() : null } : null;
}

// the brush takes whole triangles near the point that face the same way as the surface under it:
// the back of a thin finger or the next leg is near in space but turned away (Blender then keeps only
// what hangs together with the spot under the brush)
export function dabOne(m, p, nrm, id) {
  const tris = new Set();
  eachNear(m, p, paint.radius, (i) => tris.add((i / 3) | 0));
  const tn = m.tnormal;
  for (const t of tris) {
    if (nrm && tn[t * 3] * nrm.x + tn[t * 3 + 1] * nrm.y + tn[t * 3 + 2] * nrm.z < 0.2) continue;
    const stroke = paint.stroke;
    if (stroke?.m === m && !stroke.before.has(t)) stroke.before.set(t, m.vlabel[t * 3]);
    setT(m, t, id);
  }
}
export function dab(m, p, nrm) {
  const id = paint.tool === 'erase' ? -1 : paint.order.indexOf(paint.layer);
  dabOne(m, p, nrm, id);
  if (paint.mirror) dabOne(m, new THREE.Vector3(-p.x, p.y, p.z), nrm ? new THREE.Vector3(-nrm.x, nrm.y, nrm.z) : null, id);
}

export function paintStatus(text, error = false) {  // in the panel: a banner above would move the model under the cursor
  const el = $('paintStatus');
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('err', error);
}

export async function sendOp(m, op) {
  paint.busy = true;
  try {
    const res = await api('/api/parts/stroke', { method: 'POST', body: JSON.stringify({ object: m.names, op, mirror_x: paint.mirror }) });
    if (!(res.tris && applyTris(res)) && res.centers) colorCenters(m, res.centers, paint.order.indexOf(op.label));
    paint.counts.set(res.object, res.parts);
    sumCounts();
    renderLayers();
    paintStatus(op.kind === 'fill' ? (res.faces ? `${op.label}: ${fmtNum(res.faces)} Flächen gefüllt` : 'Nichts gefüllt: dort ist schon eine andere Ebene.')
      : op.kind === 'erase' ? `${fmtNum(res.faces)} Flächen freigegeben` : `${op.label}: ${fmtNum(res.faces)} Flächen`);
  } catch (err) {
    paintStatus(err.message, true);
    loadPaintState().catch(() => {});
  }
  paint.busy = false;
}

// middle mouse rotates the model (also outside paint mode) instead of starting the browser's auto-scroll
renderer.domElement.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
renderer.domElement.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!paint.on || e.button !== 0) return;
  if (paint.tool !== 'erase' && !paint.layer) { paintStatus('Erst eine Ebene anlegen (+ Ebene)', true); return; }
  const hit = hitAt(e);
  if (!hit) return;
  e.preventDefault();
  if (paint.tool === 'fill') {
    if (!paint.busy) sendOp(hit.m, { kind: 'fill', label: paint.layer, color: paint.layers.get(paint.layer).color, point: toBlender(hit.point), crease: paint.crease, tolerance: paint.shapeOnly ? 2 : 0.25 });
    return;
  }
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* synthetic or lost pointer */ }
  paint.stroke = { m: hit.m, points: [hit.point], last: hit.point, before: new Map() };
  dab(hit.m, hit.point, hit.normal);
});
export let moveEvent = null;
(hooks.webglPause ||= []).push(() => {
  const stroke = paint.stroke;
  paint.stroke = moveEvent = null;
  if (paint.cursor) paint.cursor.visible = false;
  if (stroke) for (const [tri, label] of stroke.before) setT(stroke.m, tri, label);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!paint.on) return;
  if (e.buttons & 6) { if (paint.cursor) paint.cursor.visible = false; return; }  // rotating or panning
  const queued = !!moveEvent;
  moveEvent = e;
  if (queued) return;
  requestAnimationFrame(() => {
    const ev = moveEvent;
    moveEvent = null;
    if (!paint.on || !ev) return;
    const hit = hitAt(ev);
    if (paint.cursor) {
      paint.cursor.visible = !!hit;
      if (hit) paint.cursor.position.copy(hit.point);
    }
    const s = paint.stroke;
    if (!s || !hit || hit.m !== s.m) return;
    const gap = hit.point.distanceTo(s.last);
    const step = Math.max(paint.radius * 0.4, 0.002);
    if (gap < step) return;
    const from = s.last;
    for (let t = step; t <= gap + 1e-9; t += step) {  // even dabs, also for fast strokes
      const p = from.clone().lerp(hit.point, Math.min(t / gap, 1));
      s.points.push(p);
      dab(s.m, p, hit.normal);
      s.last = p;
    }
  });
});
renderer.domElement.addEventListener('pointerup', () => {
  const s = paint.stroke;
  if (!paint.on || !s) return;
  paint.stroke = null;
  const kind = paint.tool === 'erase' ? 'erase' : 'brush';
  sendOp(s.m, { kind, label: kind === 'erase' ? '' : paint.layer, color: paint.layers.get(paint.layer)?.color,
    points: s.points.map(toBlender), radius: paint.radius });
});
renderer.domElement.addEventListener('pointerleave', () => { if (paint.cursor) paint.cursor.visible = false; });

export async function finishPaint() {
  const btn = $('paintDone');
  btn.disabled = true;
  btn.textContent = 'Speichert …';
  try {
    const res = await api('/api/parts/finish', { method: 'POST', body: '{}' });
    await setPaintMode(false);
    if (res.saved) showInfo(`Gespeichert als ${res.version}: ${res.label}. Der Agent findet die Ebenen mit parts_list.`);
    await refresh();
  } catch (err) { paintStatus(err.message, true); }
  btn.disabled = false;
  btn.textContent = 'Fertig';
}
$('paintBtn').addEventListener('click', () => (paint.on ? finishPaint() : setPaintMode(true)));
$('paintDone').addEventListener('click', finishPaint);
$('paintNewLayer').addEventListener('click', newLayer);
$('paintTools').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setPaintTool(b.dataset.tool); });
$('paintSize').addEventListener('input', (e) => {
  paint.radius = Number(e.target.value) / 100;
  $('paintSizeVal').textContent = `${String(e.target.value).replace('.', window.chiselLang === 'en' ? '.' : ',')} cm`;
  updateCursor();
});
$('paintCrease').addEventListener('input', (e) => { paint.crease = Number(e.target.value); $('paintCreaseVal').textContent = `${paint.crease}°`; });
$('paintShapeOnly').addEventListener('change', (e) => { paint.shapeOnly = e.target.checked; });
$('paintMirror').addEventListener('change', (e) => { paint.mirror = e.target.checked; });
$('paintUndo').addEventListener('click', async () => {
  try {
    await api('/api/parts/undo', { method: 'POST', body: '{}' });
    await loadPaintState();
    paintStatus('Letzter Schritt zurückgenommen');
  } catch (err) { paintStatus(err.message, true); }
});

(hooks.modelLoaded ||= []).push(() => {  // a new model while painting: prepare it again
  if (paint.on) { prepareMeshes(); loadPaintState().catch((e) => showError(e.message)); }
});
