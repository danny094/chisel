// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Blender's axes in the viewer frame (three.js is Y-up: Blender X = x, Y = -z, Z = y), their gizmo colours,
// and where along an axis line the mouse points (dragging a gizmo arrow, or G with X / Y / Z locked).
import * as THREE from 'three';
import { raycaster } from '../notes.js';
import { camera } from '../scene.js';
import { rayFrom } from './surface.js';

export const AXIS = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 0, -1), z: new THREE.Vector3(0, 1, 0) };
export const AXIS_COLOR = { x: '#ff3352', y: '#8bdc00', z: '#2890ff' };

// t of the point on the line c + t·a that the mouse ray passes closest to
export function axisParam(ev, c, a) {
  rayFrom(ev);
  const { origin: o, direction: b } = raycaster.ray;
  const w = c.clone().sub(o);
  const A = a.dot(b); const D = a.dot(w); const E = b.dot(w);
  const den = 1 - A * A;
  return den < 1e-6 ? 0 : (A * E - D) / den;
}
// An end-on axis has no usable projected direction. For keyboard G use a
// vertical depth gesture, measured in the view plane at the selected point.
export function depthAxis(c, k) {
  const direction = camera.position.clone().sub(c).normalize();
  return Math.abs(direction.dot(AXIS[k])) > Math.cos(5 * Math.PI / 180);
}
export function depthMove(viewDelta, k) {
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld,1).normalize();
  const vertical = viewDelta.dot(up);
  return AXIS[k].clone().multiplyScalar(-4 * vertical * Math.abs(vertical));
}
// the move along an axis between where the drag started (m0) and the mouse now
export function axisMove(ev, m0, c, k) {
  const a = AXIS[k];
  return a.clone().multiplyScalar(axisParam(ev, c, a) - axisParam(m0, c, a));
}
