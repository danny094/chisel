// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- round, soft points with a thin dark rim (like Blender's vertices) instead of hard squares: they read on light
// and dark surfaces without shouting. Every point layer of the mask editor uses this one material maker.
import * as THREE from 'three';

let tex = null;
function dotTexture() {
  if (tex) return tex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fillStyle = 'rgba(0,0,0,0.55)'; g.fill();  // rim
  g.beginPath(); g.arc(32, 32, 21, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();            // core (takes the colour)
  tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function dotMaterial(color, size, opts = {}) {
  return new THREE.PointsMaterial({ color, size, sizeAttenuation: false, map: dotTexture(), transparent: true,
    alphaTest: 0.05, depthTest: false, depthWrite: false, ...opts });
}
