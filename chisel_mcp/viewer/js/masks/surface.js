// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { raycaster, refreshSkinBounds } from '../notes.js';
import { bvh } from '../paint.js';
import { camera, mk, renderer, root, setPlaying, stopAnimation } from '../scene.js';

// ---- the surface: one rest-pose copy of the model in world space with a BVH (hits and closest points)
export function dropSurface() {
  if (mk.surface) { mk.surface.geo.disposeBoundsTree?.(); mk.surface.geo.dispose(); }
  mk.surface = null;
  for (const id of mk.views.keys()) mk.dirty.add(id);
}

export function ensureSurface() {
  if (mk.surface || !root) return mk.surface;
  stopAnimation();
  setPlaying(false);
  root.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.pose(); });
  root.updateMatrixWorld(true);
  refreshSkinBounds();
  mk.posed = true;
  const parts = [];
  const partEnds = [];
  let total = 0;
  root.traverse((o) => { if (o.isMesh) { parts.push(o); total += o.geometry.attributes.position.count; } });
  const pos = new Float32Array(total * 3);
  let tris = 0;
  for (const o of parts) tris += o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count;
  const idx = total > 65535 ? new Uint32Array(tris) : new Uint16Array(tris);
  const v = new THREE.Vector3();
  let off = 0;
  let k = 0;
  for (const o of parts) {
    const g = o.geometry;
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      pos[(off + i) * 3] = v.x; pos[(off + i) * 3 + 1] = v.y; pos[(off + i) * 3 + 2] = v.z;
    }
    if (g.index) for (let q = 0; q < g.index.count; q++) idx[k++] = off + g.index.getX(q);
    else for (let q = 0; q < p.count; q++) idx[k++] = off + q;
    off += p.count;
    partEnds.push(off);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  if (bvh) {
    geo.computeBoundsTree = bvh.computeBoundsTree;
    geo.disposeBoundsTree = bvh.disposeBoundsTree;
    geo.computeBoundsTree();
  }
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  if (bvh) mesh.raycast = bvh.acceleratedRaycast;
  mesh.updateMatrixWorld(true);
  const r = Math.max(geo.boundingSphere?.radius || 1, 0.01);
  // lift: the drawn net floats this far over the surface; mid: points closer to X = 0 count as "on the middle"
  mk.surface = { geo, mesh, partEnds, r, lift: r * 0.003, mid: r * 0.005 };
  return mk.surface;
}

export const _fa = new THREE.Vector3(); const _fb = new THREE.Vector3(); const _fc = new THREE.Vector3();
export function faceNormal(fi) {
  const g = mk.surface.geo;
  const ix = g.index.array;
  const p = g.attributes.position;
  _fa.fromBufferAttribute(p, ix[fi * 3]);
  _fb.fromBufferAttribute(p, ix[fi * 3 + 1]);
  _fc.fromBufferAttribute(p, ix[fi * 3 + 2]);
  return _fb.sub(_fa).cross(_fc.sub(_fa)).normalize().clone();
}

// closest point of the original (and its normal); without the BVH library the point stays where it is.
// While a mask "Frei im Raum" (m.space) is edited, its tools keep their points where they are: the point stays,
// only the model's normal there is given (the net still knows its outside).
const spaceEdit = () => !!mk.sel && !!mk.list.find((x) => x.id === mk.sel)?.space;
export function surfSnap(p) {
  const r = modelSnap(p);
  if (spaceEdit()) r.p = p.clone();
  return r;
}
/** the model's closest point, also for a mask "Frei im Raum" */
export function modelSnap(p) {
  const s = mk.surface;
  if (!s || !s.geo.boundsTree) return { p: p.clone(), n: null };
  const t = s.geo.boundsTree.closestPointToPoint(p, {});
  return t ? { p: t.point.clone(), n: faceNormal(t.faceIndex) } : { p: p.clone(), n: null };
}
export const mirrorX = (p) => new THREE.Vector3(-p.x, p.y, p.z);
export function onMiddle(p) {  // a point on the middle plane: X stays exactly 0
  const q = surfSnap(new THREE.Vector3(0, p.y, p.z)).p;
  q.x = 0;
  return q;
}
// a point on the middle line: no partner and (almost) X = 0. The tolerance matters: a middle point that drifted by a
// fraction of a millimetre counted as a one-sided point without partner, and mirrored steps there stopped working.
export const MID_TOL = 5e-4;  // m
export const isMid = (m, i) => m.mir[i] === i && Math.abs(m.v[i].x) < MID_TOL;

export function rayFrom(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  const normal=camera.userData?.draftNormal;
  if (normal) {
    raycaster.ray.origin.set(ndc.x,ndc.y,-1).unproject(camera);
    raycaster.ray.direction.copy(normal).negate();
    raycaster.camera=camera;
  } else raycaster.setFromCamera(ndc, camera);
}
export function surfaceHit(e) {
  const s = ensureSurface();
  if (!s) return null;
  rayFrom(e);
  raycaster.firstHitOnly = true;
  const h = raycaster.intersectObject(s.mesh, false)[0];
  raycaster.firstHitOnly = false;
  return h ? { p: h.point.clone(), n: faceNormal(h.faceIndex) } : null;
}
