// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { dotMaterial } from './dots.js';
import { folderById, folderOff } from '../folders.js';
import { snap } from '../gizmo.js';
import { buildMaskView, disposeMaskView, draped } from './draw.js';
import { hasEdge, insertOnEdge, pushHistory, snapshot } from './edit.js';
import { edgePoint } from './knife.js';
import { edgesOf, screenOf } from './pick.js';
import { saveMask } from './save.js';
import { maskById } from './state.js';
import { ensureSurface, mirrorX, surfSnap } from './surface.js';
import { raycaster } from '../notes.js';
import { drop } from '../references.js';
import { camera, controls, key, maskGroup, mk, root } from '../scene.js';

// ---- snapping to other masks: a point dropped near a point of another (visible) mask takes its exact position,
// so neighbouring masks share their border points and can later be joined into one clean net
export function snapTarget(x, y, exclude) {
  let best = null; let bd = 11;
  for (const [id, view] of mk.views) {  // points of other masks first
    if (id === exclude || !view.visible) continue;
    const om = maskById(id);
    const vpos = view.userData.vpos; const vis = view.userData.vis;
    if (!om || !vpos || vpos.length !== om.v.length) continue;
    vpos.forEach((q, i) => {
      if (vis && !vis[i]) return;
      const [sx, sy, sz] = screenOf(q);
      if (sz > 1) return;
      const d = Math.hypot(sx - x, sy - y);
      if (d < bd) { bd = d; best = { m: om, i, p: om.v[i].clone() }; }
    });
  }
  if (best) return best;
  bd = 9;
  for (const [id, view] of mk.views) {  // else their border edges: the other mask gets a matching point there
    if (id === exclude || !view.visible || !view.userData.epoly) continue;
    const om = maskById(id);
    if (!om) continue;
    for (const { a, b, line, border } of view.userData.epoly.values()) {
      if (!border || !om.v[a] || !om.v[b]) continue;
      const L = line.map(screenOf);
      const n = L.length - 1;
      for (let k = 0; k < n; k++) {
        const [ax, ay, az] = L[k]; const [bx, by, bz] = L[k + 1];
        if (az > 1 || bz > 1) continue;
        const dx = bx - ax; const dy = by - ay;
        const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        const d = Math.hypot(ax + u * dx - x, ay + u * dy - y);
        const t = (k + u) / n;
        if (d < bd && t > 0.04 && t < 0.96 && inView(line[k].clone().lerp(line[k + 1], u))) {
          bd = d;
          best = { m: om, edge: { a, b, t }, p: edgePoint(om, a, b, t) };
        }
      }
    }
  }
  return best;
}
export function snapVertex(m, k) {  // during a move: put point k (and its mirror partner) onto another mask's point/edge
  const [x, y, z] = screenOf(m.v[k]);
  if (z > 1) return null;
  const sn = snapTarget(x, y, m.id);
  if (!sn) return null;
  m.v[k].copy(sn.p);
  const j = m.mir[k];
  if (m.mirror && j !== k) {  // the partner goes onto the other mask's mirrored point/edge when it has one
    let twin = null;
    if (sn.edge) {
      const ma = sn.m.mir[sn.edge.a]; const mb = sn.m.mir[sn.edge.b];
      if (sn.m.mirror && !(ma === sn.edge.a && mb === sn.edge.b) && hasEdge(sn.m, ma, mb)) twin = edgePoint(sn.m, ma, mb, sn.edge.t);
    } else if (sn.m.mirror && sn.m.mir[sn.i] !== sn.i) twin = sn.m.v[sn.m.mir[sn.i]].clone();
    m.v[j].copy(twin || surfSnap(mirrorX(sn.p)).p);
  }
  return { ...sn, k };
}
// on drop: a snap onto another mask's edge becomes a real point there (mirrored too), shared exactly by both
export function nearestBorderEdge(om, p) {  // the border edge of `om` that p lies on now (an earlier insert may have split it)
  let best = null; let bd = Infinity;
  for (const [key, faces] of edgesOf(om)) {
    if (faces.length !== 1) continue;
    const [a, b] = key.split(',').map(Number);
    const ab = om.v[b].clone().sub(om.v[a]);
    const t = Math.max(0, Math.min(1, p.clone().sub(om.v[a]).dot(ab) / (ab.lengthSq() || 1)));
    const d = om.v[a].clone().addScaledVector(ab, t).distanceTo(p);
    if (d < bd) { bd = d; best = { a, b, t }; }
  }
  return best;
}
export function commitSnap(m, sn) {
  if (!sn || !sn.edge) return;
  const om = sn.m;
  const exist = om.v.findIndex((q) => q.distanceTo(sn.p) < 1e-6);  // already there (two snaps on one spot)
  if (exist >= 0) { m.v[sn.k].copy(om.v[exist]); return; }
  const ed = nearestBorderEdge(om, sn.p);
  if (!ed) return;
  const before = snapshot(om);
  const idx = insertOnEdge(om, ed.a, ed.b, sn.p.clone());
  m.v[sn.k].copy(om.v[idx]);
  const j = m.mir[sn.k];
  if (m.mirror && j !== sn.k && om.mir[idx] !== idx) m.v[j].copy(om.v[om.mir[idx]]);
  pushHistory(om, before);
  mk.dirty.add(om.id);
  saveMask(om);
}
export function snapMark(sn) {  // a short ring on the point that was snapped to
  if (mk.snapView) { maskGroup.remove(mk.snapView); mk.snapView.geometry.dispose(); mk.snapView.material.dispose(); mk.snapView = null; }
  if (!sn) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(draped(sn.p).toArray(), 3));
  mk.snapView = new THREE.Points(g, dotMaterial(0xf2c94c, 12));
  mk.snapView.renderOrder = 11;
  mk.snapView.raycast = () => {};
  maskGroup.add(mk.snapView);
}

// Which anchor points are in view: only a point clearly behind the model (the far side of a head) counts as
// hidden. The same flags decide what is drawn and what can be grabbed, so a point you see is a point you get,
// also at grazing angles where a strict depth test would bury it.
export function inView(p) {
  const s = mk.surface;
  if (!s) return true;
  const dir = p.clone().sub(camera.position);
  const dist = dir.length();
  raycaster.set(camera.position, dir.normalize());
  raycaster.firstHitOnly = true;
  const h = raycaster.intersectObject(s.mesh, false)[0];
  raycaster.firstHitOnly = false;
  return !h || h.distance > dist - Math.max(s.r * 0.05, dist * 0.04);
}
export function pointVis(view) {
  const vpos = view?.userData.vpos;
  const points = view?.userData.points;
  if (!vpos || !points) return;
  view.userData.vis = mk.xray || vpos.length > 3000 ? vpos.map(() => true) : vpos.map(inView);
  const arr = [];
  vpos.forEach((q, i) => { if (view.userData.vis[i]) arr.push(q.x, q.y, q.z); });
  points.geometry.dispose();
  points.geometry = new THREE.BufferGeometry();
  points.geometry.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  const sp = view.userData.selPoints;
  if (sp) {
    const sa = [];
    vpos.forEach((q, i) => { if (view.userData.vis[i] && mk.selPts?.has(i)) sa.push(q.x, q.y, q.z); });
    sp.geometry.dispose();
    sp.geometry = new THREE.BufferGeometry();
    sp.geometry.setAttribute('position', new THREE.Float32BufferAttribute(sa, 3));
  }
}
controls.addEventListener('change', () => { mk.visDirty = true; });

export function maskVisible(m) {
  const f = folderById(m.folder);
  if (mk.isolate && mk.sel && m.id !== mk.sel) return false;  // H: only the mask being edited
  return !mk.off.has(m.id) && !(f && folderOff(f));
}
export function applyMaskVisibility() {
  for (const [id, view] of mk.views) { const m = maskById(id); view.visible = !!m && maskVisible(m); }
}

export let creationView = null;
export function drawCreation() {
  if (creationView) { maskGroup.remove(creationView); creationView.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); creationView = null; }
  const c = mk.creating;
  if (!c || !c.pts.length) return;
  creationView = new THREE.Group();
  const arr = c.pts.flatMap((p) => draped(p.p).toArray());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  creationView.add(new THREE.Points(g, dotMaterial(0x7de3c2, 9)));
  if (c.pts.length > 1) {
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    creationView.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0x7de3c2, depthTest: false })));
  }
  creationView.traverse((o) => { o.renderOrder = 9; o.raycast = () => {}; });
  maskGroup.add(creationView);
}

export function stepMasks() {
  if (maskGroup.visible && mk.visDirty && !mk.dirty.size) { mk.visDirty = false; for (const view of mk.views.values()) pointVis(view); }
  if (!maskGroup.visible || !mk.dirty.size || !root) return;
  ensureSurface();
  for (const id of mk.dirty) { const m = maskById(id); if (m) buildMaskView(m); else disposeMaskView(id); }
  mk.dirty.clear();
}
