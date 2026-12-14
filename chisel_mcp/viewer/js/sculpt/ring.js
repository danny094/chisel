// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the brush ring, lying on the surface like Blender's: centred on the hit, turned to the surface direction under
// the brush (the same averaged normal the brushes push along), as large as the brush really is there. Seen from the
// side it becomes an ellipse, so you see which part of the form a stroke takes. Always drawn on top of the model.
import * as THREE from 'three';
import { scene } from '../scene.js';
import { gather } from './brushes.js';
import { sm } from './mesh.js';

const COLORS = { add: 0xf5b041, sub: 0x6eaaff, smooth: 0xd6d6d6 };
const Z = new THREE.Vector3(0, 0, 1);

function circle(n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}
const line = (opacity) => new THREE.LineBasicMaterial({ color: COLORS.add, transparent: true, opacity, depthTest: false, depthWrite: false });

const ring = new THREE.Group();
const outer = new THREE.LineLoop(circle(96), line(0.95));
const inner = new THREE.LineLoop(circle(64), line(0.35));  // half the radius: where the soft falloff is still strong
inner.scale.setScalar(0.5);
const dot = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
  new THREE.PointsMaterial({ color: COLORS.add, size: 4, sizeAttenuation: false, depthTest: false, depthWrite: false, transparent: true }));
for (const o of [outer, inner, dot]) { o.renderOrder = 999; o.frustumCulled = false; ring.add(o); }
ring.visible = false;
ring.name = 'chisel-sculpt-ring';
scene.add(ring);

const n = new THREE.Vector3();

/** hit: raycast hit on the sculpt mesh; worldR: brush radius in world units; kind: add / sub / smooth */
export function placeRing(hit, worldR, kind) {
  const mw = sm.mesh.matrixWorld;
  const scale = new THREE.Vector3().setFromMatrixScale(mw);
  const s = ((scale.x + scale.y + scale.z) / 3) || 1;
  const c = sm.mesh.worldToLocal(hit.point.clone()).toArray();
  const g = gather(sm.pos, c, worldR / s);
  n.set(0, 0, 0);
  g.idx.forEach((i, k) => { n.x += sm.nrm[3 * i] * g.w[k]; n.y += sm.nrm[3 * i + 1] * g.w[k]; n.z += sm.nrm[3 * i + 2] * g.w[k]; });
  if (n.lengthSq() < 1e-12 && hit.face) n.copy(hit.face.normal);
  n.transformDirection(mw);  // object -> world, normalised
  ring.position.copy(hit.point).addScaledVector(n, worldR * 0.01);
  ring.quaternion.setFromUnitVectors(Z, n);
  ring.scale.setScalar(worldR);
  const color = COLORS[kind] ?? COLORS.add;
  for (const o of [outer, inner, dot]) o.material.color.setHex(color);
  ring.visible = true;
}

export function hideRing() { ring.visible = false; }
