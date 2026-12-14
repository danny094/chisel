// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { fold, toThree } from '../scene.js';
import { freeMesh } from './workmode.js';

// Legacy free parts inherit the starter's folder point until their first
// object transform. Bound masks retain their established centroid behaviour.
export function partPivot(m) {
  if (!freeMesh(m) || m.mirror) return null;
  const xyz = m.object_origin ?? fold.list.find(f=>f.id===m.folder)?.origin;
  return xyz ? toThree(xyz) : new THREE.Box3().setFromPoints(m.v).getCenter(new THREE.Vector3());
}

export function objectCenter(masks) {
  const c = new THREE.Vector3();
  let count = 0;
  for (const m of masks) {
    const pivot = partPivot(m);
    if (pivot) { c.add(pivot); count++; }
    else for (const p of m.v) { c.add(p); count++; }
  }
  return c.multiplyScalar(1 / Math.max(1, count));
}
