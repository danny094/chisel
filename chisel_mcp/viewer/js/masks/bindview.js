// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Edit Mode shows the binding of the faces: "Glatt" (all corners smooth, smoothbind.js) tinted blue,
// "Frei" (form_rules.free) tinted violet, a mask "Frei im Raum" green, "Exakt" stays as it is. Drawn on the same skin as the mask's fill.
import * as THREE from 'three';
import { faceTriangles, skinGeometry } from './draw.js';
import { smoothSet } from './smoothbind.js';
import { withPull } from './offset.js';
import { mk } from '../scene.js';

const TINT = { smooth: 0x5fb8ff, free: 0xc08cff, space: 0x7fe08a };

export function bindingTint(group, m, N, at) {
  const free = new Set(m.form_rules?.free || []);
  const smooth = smoothSet(m);
  const parts = { smooth: [], free: [], space: [] };
  m.faces.forEach((f, fi) => {
    if (m.space) parts.space.push(...faceTriangles(m, f));  // "Frei im Raum": the whole mask
    else if (free.has(fi)) parts.free.push(...faceTriangles(m, f));
    else if (smooth.size && f.every((i) => smooth.has(i))) parts.smooth.push(...faceTriangles(m, f));
  });
  for (const [kind, tris] of Object.entries(parts)) {
    if (!tris.length) continue;
    const g = skinGeometry(tris, N, at);
    if (!g) continue;
    const tint = new THREE.Mesh(g, withPull(new THREE.MeshBasicMaterial({ color: TINT[kind], transparent: true, opacity: 0.35,
      side: THREE.DoubleSide, depthWrite: false, depthTest: !mk.xray, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -700 })));
    tint.renderOrder = 6;
    group.add(tint);
  }
}
