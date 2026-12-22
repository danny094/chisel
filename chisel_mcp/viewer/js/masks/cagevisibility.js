// SPDX-License-Identifier: AGPL-3.0-or-later
// The active mask is itself an occluder, even with no reference mesh.
// Its display geometry is in viewer coordinates. Never touch the model BVH.
import * as THREE from 'three';
import { bvh } from '../paint.js';
import { camera } from '../scene.js';

export function cageTest(fill) {
  const geometry = fill.geometry;
  const ray = new THREE.Raycaster();
  const hits = [];
  let tree;
  return p => {
    const direction = ray.ray.direction.copy(p).sub(camera.position);
    const normal=camera.userData?.draftNormal;
    const d = normal ? -direction.dot(normal) : direction.length();
    if (d < camera.near) return false;
    ray.ray.origin.copy(camera.position);
    if (normal) {
      direction.copy(normal).negate();
      ray.ray.origin.copy(p).addScaledVector(normal,d);
    } else direction.normalize();
    // The rasterized cage uses Float32 positions. Do not reject a vertex on its own triangle.
    const epsilon = 1e-6 * Math.max(d, Math.abs(p.x), Math.abs(p.y), Math.abs(p.z));
    const far = d - epsilon;
    if (bvh && geometry.index.count > 192) {
      tree ||= new bvh.MeshBVH(geometry, { indirect: true });
      const hit = tree.raycastFirst(ray.ray, fill.material.side);
      return !hit || hit.distance >= far;
    }
    hits.length = 0;
    ray.far = far;
    // Masks opt out of scene picking. Use the underlying triangle test just here.
    THREE.Mesh.prototype.raycast.call(fill,ray,hits);
    return !hits.length;
  };
}

// Selection, hover and helper dots are drawn above the mesh. They need the same
// visibility mask as the white controls even when only the camera changes.
export function filterDots(dots, ids, data) {
  const coords = [];
  for (const i of ids) {
    if (data.vis && !data.vis[i]) continue;
    const p = data.vpos[i];
    if (p) coords.push(p.x,p.y,p.z);
  }
  dots.geometry.dispose();
  dots.geometry = new THREE.BufferGeometry();
  dots.geometry.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
}
