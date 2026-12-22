// SPDX-License-Identifier: AGPL-3.0-or-later
// A local display material keeps the shared MatCaps and part highlights intact.
import * as THREE from 'three';

export function clearFade(sm) {
  if (!sm.fade) return;
  const { depth, color } = sm.fade;
  depth.removeFromParent();
  depth.material.dispose();
  color.dispose();
  sm.fade = null;
}

export function displaySurface(sm, base) {
  const { mesh, look: { opacity } } = sm;
  mesh.visible = opacity > 0;
  if (opacity === 1 || opacity === 0 || sm.fade?.base !== base) {
    clearFade(sm);
    mesh.material = base;
  }
  if (!mesh.visible || opacity === 1) return;

  if (!sm.fade) {
    // Transparent pass after the reference plane (-10000), before our colour.
    // Only the frontmost surface blends, even on folded or layered geometry.
    const depth = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({
      transparent: true, colorWrite: false, depthWrite: true, side: base.side,
    }));
    depth.renderOrder = -1;
    depth.frustumCulled = false;
    depth.raycast = () => {};
    mesh.add(depth);
    const color = base.clone();
    color.transparent = true;
    color.depthWrite = false;
    sm.fade = { base, depth, color };
  }
  mesh.material = sm.fade.color;
  mesh.material.opacity = opacity;
}
