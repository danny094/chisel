// SPDX-License-Identifier: AGPL-3.0-or-later
// Context for an isolated Sculpt mask. Walk mesh edges, never spatial neighbours.
// All distances are measured on the current surface, in transformed model units.
import * as THREE from 'three';

export function surfaceBand(sm, shown) {
  const {pos, tris, nb:{start,list}, count} = sm;
  const linear = new THREE.Matrix3().setFromMatrix4(sm.mesh.matrix);
  const box = new THREE.Box3(), delta = new THREE.Vector3();
  const d = new Float64Array(count).fill(Infinity);
  const queue = new Uint32Array(count), queued = new Uint8Array(count);
  let head = 0, tail = 0;
  function enqueue(i) {
    if (queued[i]) return;
    queue[tail++ % count] = i;
    queued[i] = 1;
  }
  for (let i = 0; i < count; i++) {
    if (!shown[i]) continue;
    d[i] = 0;
    box.expandByPoint(delta.fromArray(pos, 3*i).applyMatrix3(linear));
    for (let j = start[i]; j < start[i+1]; j++) {
      if (!shown[list[j]]) { enqueue(i); break; }
    }
  }
  // Relative to the isolated patch, independent of zoom and scene units.
  const span = box.getSize(delta);
  const width = Math.max(span.x,span.y,span.z) * 0.16;
  if (!width || !tail) return null;

  // Bounded relaxation. Also store the first sample beyond the band so
  // coarse triangles fade at the right distance instead of at their far end.
  while (head < tail) {
    const u = queue[head++ % count], k = 3*u;
    queued[u] = 0;
    for (let j = start[u]; j < start[u+1]; j++) {
      const v = list[j], t = 3*v;
      if (d[v] <= d[u]) continue;
      delta.set(pos[t]-pos[k], pos[t+1]-pos[k+1], pos[t+2]-pos[k+2]);
      const distance = d[u] + delta.applyMatrix3(linear).length();
      if (distance >= d[v]) continue;
      d[v] = distance;
      if (distance < width) enqueue(v);
    }
  }
  const indices = [], fade = new Float32Array(count);
  for (let i = 0; i < count; i++) fade[i] = d[i] < Infinity ? d[i]/width : 2;
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i], b = tris[i+1], c = tris[i+2];
    if (shown[a] && shown[b] && shown[c]) continue;
    if (d[a] < width || d[b] < width || d[c] < width) indices.push(a,b,c);
  }
  return indices.length ? {indices, fade} : null;
}

export function setBand(sm, enabled) {
  const iso = sm.isolation;
  if (!iso) return false;
  iso.band?.dispose();
  iso.band = null;
  if (!enabled) return true;
  const band = surfaceBand(sm, iso.shown);
  if (!band) return false;
  const geo = new THREE.BufferGeometry();
  // Shared positions follow the seam as it moves. No edits to the source index.
  for (const key of ['position','normal']) geo.setAttribute(key,sm.mesh.geometry.getAttribute(key));
  geo.setIndex(band.indices);
  geo.setAttribute('bandDistance',new THREE.BufferAttribute(band.fade,1));
  const mat = sm.look.material.clone();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.opacity = 0.38;
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float bandDistance; varying float distanceRatio;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n distanceRatio = bandDistance;');
    shader.fragmentShader = 'varying float distanceRatio;\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>',
        'diffuseColor.a *= 1.0 - smoothstep(0.0, 1.0, distanceRatio);\n#include <opaque_fragment>');
  };
  const view = new THREE.Mesh(geo,mat);
  view.name = 'sculpt-mask-context';
  view.onBeforeRender = () => { mat.opacity = 0.38 * sm.mesh.material.opacity; };
  view.frustumCulled = false;
  view.raycast = () => {};
  sm.mesh.add(view);
  iso.band = {
    syncLook() {
      mat.color.copy(sm.look.material.color);
      mat.matcap = sm.look.material.matcap;
    },
    dispose() {
      view.removeFromParent();
      geo.deleteAttribute('position');
      geo.deleteAttribute('normal');
      geo.dispose();
      mat.dispose();
    }
  };
  return true;
}
