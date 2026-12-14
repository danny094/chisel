// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Axis components are in Blender order. Never derive positions from rounded UI text.
import * as THREE from 'three';
import { AXIS } from './axis.js';

export const axes = ['x','y','z'];
export function components(md) {
  if (md.xyz) return md.xyz;
  if (md.kind === 'grab') return axes.map(a => md.displacement?.dot(AXIS[a]) ?? 0);
  if (md.kind === 'scale') return axes.map(a => !md.axis || a === md.axis ? md.factor ?? 1 : 1);
  if (md.axis || !md.angle) return axes.map(a => md.axis === a ? md.angle || 0 : 0);
  // Free mouse rotation is around the view direction. Resolve that same rotation
  // in the Blender basis for display without changing the active rotation.
  const v = new THREE.Vector3(...axes.map(a => md.viewAxis.dot(AXIS[a])));
  const q = new THREE.Quaternion().setFromAxisAngle(v,md.angle);
  const e = new THREE.Euler().setFromQuaternion(q,'ZYX');
  return [e.x,e.y,e.z];
}

export function displacement(xyz) {
  return new THREE.Vector3(xyz[0],xyz[2],-xyz[1]);
}

export function componentOffset(d,md,weight) {
  // Fixed extrinsic X, then Y, then Z. Input order never defines composition.
  if (md.kind === 'rotate') {
    axes.forEach((a,i) => d.applyAxisAngle(AXIS[a],md.xyz[i]*weight));
  } else {
    axes.forEach((a,i) => d.addScaledVector(AXIS[a],d.dot(AXIS[a])*(md.xyz[i]-1)*weight));
  }
  return d;
}
