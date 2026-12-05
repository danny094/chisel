// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the chosen edges and faces of the mask being edited, orange like in Blender, and the one under the mouse
// in mint. This overlay can update without rebuilding or moving the mask geometry.
import * as THREE from 'three';
import { displayedElement } from './modview.js';
import { faceTriangles, skinGeometry } from './draw.js';
import { dotMaterial } from './dots.js';
import { selectionFor } from './selection.js';
import { withPull } from './offset.js';
import { retire } from './retire.js';
import { ekey } from './state.js';
import { mk } from '../scene.js';

const ORANGE = 0xff9a3c;
const MINT = 0x7de3c2;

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

export function refreshSelection(m, view = mk.views.get(m.id)) {
  const state = selectionFor(m);
  const context = view?.userData.selectionContext;
  if (!context) return;
  const { at, on, N, epoly } = context;
  const group = view.userData.selection ||= new THREE.Group();
  if (!group.parent) view.add(group);
  for (const child of group.children.slice()) {
    child.geometry.dispose();
    retire(child.material);  // keeps its shader program for the next overlay
    child.removeFromParent();
  }
  const mode = mk.selMode;
  const result = view.userData.evaluated;
  const display = ids => result ? [...ids].map(id => displayedElement(result,mode,id)).filter(id => id != null) : ids;
  const chosen = new Set(display(state?.selected || []));
  const base = m;
  if (result) m = result;
  if (mode === 'e') lines(group, chosen, epoly, ORANGE, 1);
  if (mode === 'f' && chosen.size) faces(group, m, [...chosen], N, at, ORANGE, 0.32);
  const path = state && mk.pathPreview?.mask === base ? display(mk.pathPreview.ids) : null;
  const h = result ? (mk.hover?.mesh === result ? mk.hover : null) : (mk.hover?.mesh ? null : mk.hover);
  if (mode === 'e') {
    const edges = path || (h?.edge ? [ekey(h.edge.a, h.edge.b)] : []);
    lines(group, edges, epoly, MINT, 1);
  } else if (mode === 'f') {
    const ids = path || (h?.face != null && m.faces[h.face] ? [h.face] : []);
    if (ids.length) faces(group, m, ids, N, at, MINT, 0.42);
  } else {
    const points = path || (h?.i != null && m.v[h.i] ? [h.i] : []);
    if (!points.length) return;
    if (path) lines(group, points.slice(1).map((i, j) => ekey(points[j], i)), epoly, MINT, 1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(i => on(i).toArray()), 3));
    const dots = new THREE.Points(geo, dotMaterial(MINT, 10));
    dots.renderOrder = 9;
    group.add(dots);
  }
}
