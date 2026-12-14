// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { withPull } from './offset.js';

// Blender marks the generated faces in the very same BMesh result. Their
// polygon boundaries contain the actual rails and cross edges, no tessellation.
export function bevelLines(mesh,xray) {
  if (!mesh.bevel_faces?.length) return null;
  const seen=new Set(), points=[];
  for (const id of mesh.bevel_faces) {
    const f=mesh.faces[id];
    for (let k=0;k<f.length;k++) {
      const a=f[k], b=f[(k+1)%f.length];
      const key=Math.min(a,b)*mesh.v.length+Math.max(a,b);
      if (seen.has(key)) continue;
      seen.add(key);
      points.push(mesh.v[a],mesh.v[b]);
    }
  }
  if (!points.length) return null;
  const material=withPull(new THREE.LineBasicMaterial({
    color:xray?0xb9f9ef:0x18232b,transparent:true,opacity:xray ? .72 : .83,
    depthTest:!xray,depthWrite:false,
  }));
  const lines=new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points),material);
  lines.name='Bevel segments';
  lines.renderOrder=7;
  lines.raycast=()=>{};
  return lines;
}
