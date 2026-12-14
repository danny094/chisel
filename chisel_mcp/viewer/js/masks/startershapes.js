// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Keep the original 25 mm grid for callers without an argument. The menu
// passes its checkbox explicitly. Both variants have the same 100 mm bounds.
import { starterCube } from './facegroups.js';

function sheet(subdivide = true) {
  const step = subdivide ? 1 : 4;
  const stride = 4 / step + 1;
  const verts = [], faces = [];
  for (let y = 0; y <= 4; y+=step) for (let x = 0; x <= 4; x+=step) {
    const i = verts.length;
    verts.push([(x-2)*.025,(y-2)*.025,0]);
    if (x && y) faces.push([i-stride-1,i-stride,i,i-1]);
  }
  return {verts, faces, face_groups:faces.map(() => 1), space:true};
}

function cylinder(subdivide = true) {
  const bands = subdivide ? 4 : 1;
  const verts = [], faces = [], n = 16;
  const ring = Array.from({length:n}, (_, i) => i);
  for (let level = 0; level <= bands; level++) for (const i of ring) {
    const angle = i * (2*Math.PI/n);
    verts.push([.05*Math.cos(angle),.05*Math.sin(angle),(level*4/bands-2)*.025]);
    if (level) {
      const a = (level-1)*n+i, b = (level-1)*n+(i+1)%n;
      faces.push([a,b,b+n,a+n]);
    }
  }
  const face_groups = faces.map(() => 3);
  faces.push(ring.map(i => bands*n+i),ring.slice().reverse());
  face_groups.push(1,2);
  return {verts, faces, face_groups, space:true};
}

export const starters = new Map([
  ['cube', {label:'Würfel', make:starterCube}],
  ['plane', {label:'Ebene', make:sheet}],
  ['cylinder', {label:'Zylinder', make:cylinder}],
]);
