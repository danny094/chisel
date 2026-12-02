// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the hits of the "Prüfen" panel in the net of the chosen mask: a red dot in the middle of a face, a red line on
// an edge, a red dot on a point. Recomputed with every redraw, so they follow the edits; the counts in the panel are
// refreshed here too (only while the panel is open).
import * as THREE from 'three';
import { CHECKS, hits, runCheck } from './checks.js';
import { dotMaterial } from './dots.js';
import { mk } from '../scene.js';

const RED = 0xff5a6e;
mk.checkOn = new Set();
mk.checkShow = false;

export function drawChecks(group, m, on) {
  const open = document.getElementById('checkSec')?.open;
  if (!open && !mk.checkShow) return;
  const pts = []; const segs = [];
  for (const c of CHECKS) {
    const want = mk.checkShow && mk.checkOn.has(c.id);
    if (!open && !want) continue;
    const r = runCheck(c, m);
    const cnt = document.querySelector(`#checkList [data-n="${c.id}"]`);
    if (cnt) cnt.textContent = String(hits(r));
    if (!want) continue;
    for (const fi of r.faces || []) {
      const f = m.faces[fi];
      const p = new THREE.Vector3();
      f.forEach((i) => p.add(on(i)));
      pts.push(...p.multiplyScalar(1 / f.length).toArray());
    }
    for (const i of r.points || []) pts.push(...on(i).toArray());
    for (const [a, b] of r.edges || []) segs.push(...on(a).toArray(), ...on(b).toArray());
  }
  if (pts.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const p = new THREE.Points(g, dotMaterial(RED, 10, { opacity: 0.95 }));
    p.renderOrder = 10;
    group.add(p);
  }
  if (segs.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
    const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: RED, depthTest: false, transparent: true }));
    l.renderOrder = 10;
    group.add(l);
  }
}
