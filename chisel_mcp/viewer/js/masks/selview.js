// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the chosen edges and faces of the mask being edited, orange like in Blender, and the one under the mouse
// in mint. The selection is a set of points: an edge counts as chosen when both its ends are, a face when all its
// corners are (Blender keeps it the same way).
import * as THREE from 'three';
import { faceTriangles, skinGeometry } from './draw.js';
import { withPull } from './offset.js';
import { ekey } from './state.js';
import { mk } from '../scene.js';

const ORANGE = 0xff9a3c;
const MINT = 0x7de3c2;

export const edgeChosen = (a, b) => mk.selPts.has(a) && mk.selPts.has(b);
export const faceChosen = (f) => f.every((i) => mk.selPts.has(i));

function lines(group, list, epoly, color, opacity) {
  const arr = [];
  for (const key of list) {
    const e = epoly.get(key);
    if (!e) continue;
    for (let k = 0; k + 1 < e.line.length; k++) arr.push(...e.line[k].toArray(), ...e.line[k + 1].toArray());
  }
  if (!arr.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  const l = new THREE.LineSegments(g, withPull(new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: !mk.xray })));
  l.renderOrder = 8;
  group.add(l);
}
function faces(group, m, list, N, at, color, opacity) {
  const g = skinGeometry(list.flatMap((fi) => faceTriangles(m, m.faces[fi])), N, at);
  if (!g) return;
  const f = new THREE.Mesh(g, withPull(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: !mk.xray,
    side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -700 })));
  f.renderOrder = 6;
  group.add(f);
}

export function drawSelection(group, m, { at, N, epoly }) {
  const chosenEdges = [...epoly.keys()].filter((k) => { const e = epoly.get(k); return edgeChosen(e.a, e.b); });
  const chosenFaces = m.faces.map((f, i) => (faceChosen(f) ? i : -1)).filter((i) => i >= 0);
  if (chosenFaces.length) faces(group, m, chosenFaces, N, at, ORANGE, 0.32);
  if (chosenEdges.length) lines(group, chosenEdges, epoly, ORANGE, 1);
  const h = mk.hover;
  if (mk.selMode === 'e' && h?.edge) lines(group, [ekey(h.edge.a, h.edge.b)], epoly, MINT, 1);
  if (mk.selMode === 'f' && h?.face != null && m.faces[h.face]) faces(group, m, [h.face], N, at, MINT, 0.28);
}
