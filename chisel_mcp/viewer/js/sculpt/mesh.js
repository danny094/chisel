// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the mesh being sculpted: Blender's own points and triangles (GET /api/sculpt/mesh), shown in place of the
// object from the step's model.glb (that one splits points at UV seams, so it cannot be written back).
import * as THREE from 'three';
import { api } from '../core.js';
import { materials, root, scene } from '../scene.js';
import { bvh } from '../paint.js';
import { clearProtection } from './brushmask.js';
import { neighbours } from './brushes.js';
import { Marks, allNormals, localNormals, vertexTris } from './normals.js';

// Blender world (Z up) -> three world (Y up), the same as scene.js toThree
const TO_THREE = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);

export const sm = {
  obj: null,      // Blender object name
  strandBinding: null,
  mesh: null,     // THREE.Mesh
  pos: null,      // Float32Array, object space (Blender local)
  base: null,     // pos as Blender has it (loaded or last saved): what changed() compares against
  nrm: null,      // Float32Array, vertex normals
  nb: null,       // neighbours for Smooth
  tris: null, face: null, vt: null,  // triangles, their normals, point -> triangles (normals.js)
  moved: null, tm: null, vm: null,   // points moved since the last frame; scratch sets
  refitAt: 0,
  refitGap: 0,    // ms between refits during a stroke (refresh)
  count: 0,
  hidden: [],     // three objects of model.glb hidden while sculpting
  warnings: [],
  strands: new Set(),  // strand meshes: they follow their base object and are not parts to sculpt
};

const b64ToBuf = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0)).buffer;
function bufToB64(arr) {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

/**
 * the points that moved since Blender last got them, for /api/sculpt/* as {count, idx, co}: point numbers (uint32)
 * and their positions (float32), base64. Compared point by point against sm.base, so strokes, undo and redo all count.
 */
export function changed() {
  const { pos, base, count } = sm;
  const idx = [];
  for (let i = 0; i < count; i++) {
    const k = i * 3;
    if (pos[k] !== base[k] || pos[k + 1] !== base[k + 1] || pos[k + 2] !== base[k + 2]) idx.push(i);
  }
  const ids = Uint32Array.from(idx), co = new Float32Array(ids.length * 3);
  ids.forEach((i, j) => co.set(pos.subarray(i * 3, i * 3 + 3), j * 3));
  return { count, idx: bufToB64(ids), co: bufToB64(co) };
}

/** Blender now has what the viewer shows: the next changed() starts from here */
export function markSaved() { sm.base.set(sm.pos); }

/** mesh objects of the shown step that can be sculpted (their Blender names) */
export function sculptable() {
  const names = [];
  root?.traverse((o) => {
    const name = o.userData?.name || o.name;
    if (o.isMesh && name && !names.includes(name) && !o.userData?.chiselMask && !sm.strands.has(name)) names.push(name);
  });
  return names;
}

/** which meshes of the scene are strands (GET /api/sculpt/strands); kept as it was when Blender cannot answer */
export async function loadStrandMeshes() {
  try { sm.strands = new Set((await api('/api/sculpt/strands')).meshes); } catch { /* keep the last list */ }
}

export async function loadMesh(name) {
  const data = await api(`/api/sculpt/mesh?object=${encodeURIComponent(name)}`);
  unload();
  const pos = new Float32Array(b64ToBuf(data.verts));
  const tris = new Uint32Array(b64ToBuf(data.tris));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(tris, 1));
  // the BVH sorts the triangle list in place: build it before anything keeps triangle numbers (vertexTris)
  if (bvh) geo.boundsTree = new bvh.MeshBVH(geo);
  const nrm = new Float32Array(pos.length);
  const face = new Float32Array(tris.length);
  const vt = vertexTris(tris, data.count);
  allNormals(pos, tris, face, nrm, vt);
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, materials.matcap);
  mesh.frustumCulled = false;  // its bounds are only renewed at the end of a stroke
  const m = new THREE.Matrix4().set(...data.matrix);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(TO_THREE).multiply(m);
  mesh.matrixWorldNeedsUpdate = true;
  mesh.name = 'chisel-sculpt';
  if (bvh) mesh.raycast = bvh.acceleratedRaycast;
  scene.add(mesh);
  Object.assign(sm, { obj: data.object, mesh, pos, base: pos.slice(), nrm, nb: neighbours(tris, data.count), tris, face, vt,
    moved: new Marks(data.count), tm: new Marks(tris.length / 3), vm: new Marks(data.count), refitAt: 0, refitGap: REFIT_MS,
    count: data.count, warnings: data.warnings || [], strandBinding: data.strandBinding });
  hideOriginal(data.object);
  return data;
}

/** a new step was loaded: its copy of the object must stay hidden */
export function rehide() { if (sm.obj) hideOriginal(sm.obj); }

function hideOriginal(name) {
  sm.hidden = [];
  root?.traverse((o) => {
    if ((o.userData?.name || o.name) === name && o.visible) { o.visible = false; sm.hidden.push(o); }
  });
}

/** the brushes moved these points (an index list); refresh('local') updates around them */
export function touch(idx) {
  if (idx) for (const i of idx) sm.moved.add(i);
}

const REFIT_MS = 150;  // the hit-test tree during a stroke: often enough to hit what was built up, not every frame

function upload(attr, lo, hi) {
  if (attr.addUpdateRange && lo <= hi) { attr.clearUpdateRanges(); attr.addUpdateRange(lo * 3, (hi - lo + 1) * 3); }
  attr.needsUpdate = true;
}

/**
 * after brushes moved points.
 * 'local': normals around the touched points only, upload just that range, hit-test tree at most every 150 ms;
 * 'end': a stroke ended: tree and bounds; 'full' (undo, load): everything.
 */
export function refresh(mode = 'full') {
  const geo = sm.mesh.geometry;
  const { position, normal } = geo.attributes;
  if (mode === 'local') {
    if (!sm.moved.list.length) return;
    const [lo, hi] = localNormals(sm.pos, sm.tris, sm.face, sm.nrm, sm.vt, sm.moved.list, sm.tm, sm.vm);
    sm.moved.clear();
    upload(position, lo, hi);
    upload(normal, lo, hi);
    if (performance.now() - sm.refitAt > sm.refitGap) {
      // A refit of a few million points takes longer than REFIT_MS: then it would run every frame and stall the
      // brush. Wait at least four times its own cost, so the brush keeps most of the time.
      const start = performance.now();
      geo.boundsTree?.refit();
      sm.refitAt = performance.now();
      sm.refitGap = Math.max(REFIT_MS, 4 * (sm.refitAt - start));
    }
    return;
  }
  if (mode === 'full') {
    allNormals(sm.pos, sm.tris, sm.face, sm.nrm, sm.vt);
    for (const a of [position, normal]) { a.clearUpdateRanges?.(); a.needsUpdate = true; }
  } else if (sm.moved.list.length) {
    refresh('local');
  }
  sm.moved.clear();
  geo.boundsTree?.refit();
  sm.refitAt = performance.now();
  geo.computeBoundingSphere();
}

export function unload() {
  clearProtection(sm);
  sm.maskPanel=false;
  if (sm.mesh) {
    scene.remove(sm.mesh);
    sm.mesh.geometry.dispose();
  }
  for (const o of sm.hidden) o.visible = true;
  Object.assign(sm, { obj: null, mesh: null, pos: null, base: null, nrm: null, nb: null, tris: null, face: null, vt: null, moved: null, tm: null,
    vm: null, count: 0, hidden: [], warnings: [] });
}
