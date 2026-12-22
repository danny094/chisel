// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { hooks } from '../core.js';
import { filterDots } from './cagevisibility.js';
import { previewInput } from './modview.js';
import { dotMaterial } from './dots.js';
import { folderById, folderOff } from '../folders.js';
import { snap } from '../gizmo.js';
import { buildMaskView, disposeMaskView, draped, edgePoint, sharedLift } from './draw.js';
import { hasEdge, insertOnEdge, mergeOwn, pushHistory, snapshot } from './edit.js';
import { guideOnModel, guideTargets, nearestGuideSpot } from './guidesnap.js';
import { edgesOf } from './pick.js';
import { saveMask } from './save.js';
import { maskById } from './state.js';
import { ensureSurface, mirrorX, onMiddle, surfSnap } from './surface.js';
import { raycaster } from '../notes.js';
import { drop } from '../references.js';
import { camera, controls, fold, fovScale, key, maskGroup, mk, renderer, root } from '../scene.js';

// ---- snapping, like Blender's "Closest": while a point moves, the target nearest to it ON SCREEN wins. Targets are
// the points of every visible mask (the moving mask's own other points too: those merge on drop) and the border
// edges of the other masks (the other mask gets a matching point there). A point has a few pixels head start over
// an edge, so a corner is easy to hit. Only what can be seen counts: a point on the back of a beam never wins.
// Snapping comes before the model under the cursor: at a roof edge the cursor ray may hit the wall far behind, but
// a point that LOOKS close is still taken. Ctrl held while moving: no snapping.
const R_PT = 14; const R_ED = 10; const PT_HEAD = 4;
function projector() {
  const r = renderer.domElement.getBoundingClientRect();
  const v = new THREE.Vector3();
  return (p) => { v.copy(p).project(camera); return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height, v.z]; };
}
// everything that can be snapped to right now, on screen. own = the mask being moved, ownSkip = its points that
// are no targets (the moving ones); ownSkip null = none of its points. A point of another mask that already sits on
// one of those (a shared border point) is no target either, nor are the edges starting there: that point is
// connected already, and taking it would only make the move stick or fold a new edge back onto the old one.
export function snapField(own = null, ownSkip = null) {
  const at = projector();
  const pts = []; const edges = [];
  const tied = own && ownSkip ? [...ownSkip].map((i) => own.v[i]).filter(Boolean) : [];
  const isTied = (q) => tied.some((t) => t.distanceToSquared(q) < 1e-12);
  for (const [id, view] of mk.views) {
    if (!view.visible) continue;
    const om = maskById(id);
    if (!om) continue;
    const isOwn = !!own && id === own.id;
    if (isOwn && !ownSkip) continue;
    const result = view.userData.evaluated;
    if (result || previewInput(om)) {
      if (!result) continue;
      const visible = view.userData.vis;
      view.userData.vpos.forEach((q,i) => {
        const base = result.baseVertex.get(i);
        if ((!mk.xray && visible && !visible[i]) || result.cutVerts.has(i) ||
            (isOwn && (base == null || ownSkip.has(base))) || (!isOwn && isTied(q))) return;
        const [x,y,z] = at(q);
        if (z <= 1) pts.push({x,y,m:om,i:base,preview:q,own:isOwn});
      });
      if (!isOwn) for (const edge of view.userData.epoly.values()) {
        if (edge.border && !(result.cutVerts.has(edge.a) && result.cutVerts.has(edge.b)))
          edges.push({m:om,preview:edge.line,s:edge.line.map(at)});
      }
      continue;
    }
    const fresh = view.userData.vpos?.length === om.v.length;  // an extrude just added points: use the raw ones
    const vpos = fresh ? view.userData.vpos : om.v;
    const vis = fresh && !mk.xray ? view.userData.vis : null;
    vpos.forEach((q, i) => {
      if (om.cutVerts?.has(i) || (isOwn && ownSkip.has(i)) || (vis && !vis[i]) || (!isOwn && tied.length && isTied(om.v[i]))) return;
      const s = at(q);
      if (s[2] <= 1) pts.push({ x: s[0], y: s[1], m: om, i, own: isOwn });
    });
    if (isOwn || !view.userData.epoly) continue;
    for (const { a, b, line, border } of view.userData.epoly.values()) {
      if (!border || (om.cutVerts?.has(a) && om.cutVerts.has(b)) || !om.v[a] || !om.v[b] || (tied.length && (isTied(om.v[a]) || isTied(om.v[b])))) continue;  // starts at a shared point
      edges.push({ m: om, a, b, s: line.map(at) });
    }
  }
  return { pts, edges, at, guides: guideTargets(at) };  // and the visible guide lines (guidesnap.js)
}
// the best target for a point seen at (x, y), or null; score = pixels (minus the head start for a point)
export function nearestSnap(field, x, y, guidesOnly = false) {
  let best = null; let bs = R_PT - PT_HEAD;
  for (const c of guidesOnly ? [] : field.pts) {
    const d = Math.hypot(c.x - x, c.y - y) - PT_HEAD;
    if (d < bs) { bs = d; best = c; }
  }
  let guidePt = null;  // a corner of a guide line competes like a mask point
  for (const c of field.guides?.pts || []) {
    const d = Math.hypot(c.x - x, c.y - y) - PT_HEAD;
    if (d < bs && (mk.xray || inView(c.p))) { bs = d; guidePt = c; best = null; }
  }
  const cand = [];
  for (const e of guidesOnly ? [] : field.edges) {
    const n = e.s.length - 1;
    for (let k = 0; k < n; k++) {
      const [ax, ay, az] = e.s[k]; const [bx, by, bz] = e.s[k + 1];
      if (az > 1 || bz > 1) continue;
      const dx = bx - ax; const dy = by - ay; const L = dx * dx + dy * dy;
      const u = L > 1e-9 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
      const d = Math.hypot(ax + dx * u - x, ay + dy * u - y);
      const t = (k + u) / n;
      if (d < Math.min(R_ED, bs) && t > 0.04 && t < 0.96) cand.push({ e, t, d });
    }
  }
  const near = cand.sort((p, q) => p.d - q.d).slice(0, 4);
  const gs = field.guides ? nearestGuideSpot(field.guides.lines, x, y, Math.min(R_ED, bs)) : null;
  if (gs) near.push({ guide: gs, d: gs.d });  // a spot on a guide line competes like a mask's border edge
  near.sort((p, q) => p.d - q.d);
  for (const c of near) {  // the nearest edge spots that are not behind the model
    if (c.guide) {
      const g = guideOnModel(c.guide.p, field.at);  // along the view ray onto the model (Shift: exactly on the line)
      if (mk.xray || inView(g.p)) return { guide: true, pair: c.guide.pair, exact: g.exact, p: g.p, score: c.d };
      continue;
    }
    if (c.e.preview) {
      const line = c.e.preview, pos = c.t*(line.length-1), k = Math.min(Math.floor(pos),line.length-2);
      const p = line[k].clone().lerp(line[k+1],pos-k);
      if (mk.xray || inView(p)) return {m:c.e.m,preview:true,p,score:c.d};
      continue;
    }
    const p = edgePoint(c.e.m, c.e.a, c.e.b, c.t);
    if (mk.xray || inView(p)) return { m: c.e.m, edge: { a: c.e.a, b: c.e.b, t: c.t }, p, score: c.d };
  }
  if (guidePt) { const g = guideOnModel(guidePt.p, field.at); return { guide: true, pair: guidePt.pair, exact: g.exact, p: g.p, score: bs }; }
  if (!best) return null;
  return { m: best.m, i: best.i, preview:!!best.preview, p: (best.preview || best.m.v[best.i]).clone(), score: bs, ...(best.own ? { own: true } : {}) };
}
export function snapTarget(at, exclude) {  // a click while creating: the target under the cursor
  const field = snapField(exclude ? maskById(exclude) : null, null);
  const [x, y, z] = field.at(at);
  return z > 1 ? null : nearestSnap(field, x, y);
}
// put point k (and its mirror partner) onto the target
export function applySnap(m, k, sn) {
  if (!sn) return null;
  m.v[k].copy(sn.p);
  const j = m.mir[k];
  if (m.mirror && j !== k) {  // the partner goes onto the target's mirror point/edge when there is one
    let twin = null;
    if (sn.preview && sn.i == null) twin = null;
    else if (sn.guide) twin = sn.pair && sn.exact ? mirrorX(sn.p) : null;  // exactly on a mirrored line: on its mirror copy
    else if (sn.own) twin = m.v[m.mir[sn.i]].clone();
    else if (sn.edge) {
      const ma = sn.m.mir[sn.edge.a]; const mb = sn.m.mir[sn.edge.b];
      if (sn.m.mirror && !(ma === sn.edge.a && mb === sn.edge.b) && hasEdge(sn.m, ma, mb)) twin = edgePoint(sn.m, ma, mb, sn.edge.t);
    } else if (sn.m.mirror && sn.m.mir[sn.i] !== sn.i) twin = sn.m.v[sn.m.mir[sn.i]].clone();
    m.v[j].copy(twin || surfSnap(mirrorX(sn.p)).p);
  }
  return { ...sn, k };
}
export function snapPoint(m, k, skip, field = snapField(m, skip)) {  // one moving point (skip: points that move too)
  const [x, y, z] = field.at(m.v[k]);
  return z > 1 ? null : applySnap(m, k, nearestSnap(field, x, y, m.cutVerts?.has(k)));
}
// many moving points (G, a dragged edge or face): the one nearest to a target snaps, the rest keep their distance
export function snapGroup(m, idx, field, place) {
  let best = null;
  for (const i of idx) {
    const [x, y, z] = field.at(m.v[i]);
    if (z > 1) continue;
    const sn = nearestSnap(field, x, y, m.cutVerts?.has(i));
    if (sn && (!best || sn.score < best.score)) best = { ...sn, k: i };
  }
  if (!best) return null;
  const shift = best.p.clone().sub(m.v[best.k]);
  for (const i of idx) if (i !== best.k) place(m, i, m.v[i].clone().add(shift));
  return applySnap(m, best.k, best);
}
export function extrudeSnaps(m, ex) {  // the two new points of an extruded edge
  const tied = new Set([ex.a, ex.b, ex.a2, ex.b2, m.mir[ex.a2], m.mir[ex.b2], m.mir[ex.a], m.mir[ex.b]]);
  const field = snapField(m, tied);
  return [snapPoint(m, ex.a2, tied, field), ex.cross ? null : snapPoint(m, ex.b2, tied, field)];
}
// drop: edge snaps become real points of the other mask, snaps onto own points merge
export function dropSnaps(m, snaps) {
  for (const sn of snaps) if (sn && !sn.own) commitSnap(m, sn);
  return mergeOwn(m, snaps);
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
  // where the shared point will be drawn by both masks (see sharedBorder in draw.js), not a spot of its own
  const s = sn.i != null && sn.m.id !== mk.sel ? surfSnap(sn.p) : null;
  const at = sn.preview ? sn.p : s?.n ? s.p.addScaledVector(s.n.normalize(), sharedLift()) : draped(sn.p);
  g.setAttribute('position', new THREE.Float32BufferAttribute(at.toArray(), 3));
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
  const normal=camera.userData?.draftNormal;
  const dist = normal ? -dir.dot(normal) : dir.length();
  if (normal) raycaster.set(p.clone().addScaledVector(normal,dist),normal.clone().negate());
  else raycaster.set(camera.position, dir.normalize());
  raycaster.firstHitOnly = true;
  const h = raycaster.intersectObject(s.mesh, false)[0];
  raycaster.firstHitOnly = false;
  return !h || h.distance > dist - Math.max(s.r * 0.05, dist * 0.04 * fovScale());
}
export function pointVis(view) {
  const vpos = view?.userData.vpos;
  const points = view?.userData.points;
  if (!vpos || !points) return;
  const data = view.userData;
  const active = data.mask === mk.sel;
  if (mk.xray || (!active && vpos.length > 3000)) data.vis = vpos.map(() => true);
  else data.vis = vpos.map(p => ((!fold.meshOn && active) || inView(p)) &&
    (!active || mk.selMode !== 'v' || !data.cageVisible || data.cageVisible(p)));
  if (active) {
    if (data.scope) data.vis = data.vis.map((ok,i) => ok && data.scope.v.has(i));
    for (const [layer,ids] of data.pointHelpers || []) filterDots(layer,ids,data);
    if (data.hoverDots) filterDots(...data.hoverDots,data);
  }
  // like Blender: the edited mask shows its points only when selecting points; in edge and face mode they would
  // only distract (the other masks' points stay: they are snap targets)
  const dots = view.userData.mask !== mk.sel || mk.selMode === 'v';
  const arr = [];
  if (dots) vpos.forEach((q, i) => { if (view.userData.vis[i]) arr.push(q.x, q.y, q.z); });
  points.geometry.dispose();
  points.geometry = new THREE.BufferGeometry();
  points.geometry.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  const sp = view.userData.selPoints;
  if (sp) {
    const sa = [];
    if (dots) vpos.forEach((q, i) => { if (view.userData.vis[i] && mk.selPts?.has(view.userData.evaluated ? view.userData.evaluated.baseVertex.get(i) : i)) sa.push(q.x, q.y, q.z); });
    sp.geometry.dispose();
    sp.geometry = new THREE.BufferGeometry();
    sp.geometry.setAttribute('position', new THREE.Float32BufferAttribute(sa, 3));
  }
}
controls.addEventListener('change', () => { mk.visDirty = true; });

export function maskVisible(m) {
  if (m.id === mk.sculptEditId) return false;
  const f = folderById(m.folder);
  if (mk.isolate && mk.sel && m.id !== mk.sel) return false;  // H: only the mask being edited
  return !mk.off.has(m.id) && !(f && folderOff(f));
}
hooks.maskVisible = maskVisible;
export function applyMaskVisibility() {
  for (const [id, view] of mk.views) { const m = maskById(id); view.visible = !!m && id!==mk.presetHidden && maskVisible(m); }
}

export function mirroredCorner(p, sn) {
  const twin = sn?.preview && sn.i == null ? null : sn?.guide ? (sn.pair && sn.exact ? mirrorX(sn.p) : null)
    : sn && sn.m.mirror && sn.m.mir[sn.i] !== sn.i ? sn.m.v[sn.m.mir[sn.i]].clone() : null;
  return twin || surfSnap(mirrorX(p)).p;
}

export let creationView = null;
function creationOutline(points, color, closed) {
  const drawn = points.map(draped);
  creationView.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(drawn), dotMaterial(color, 9)));
  if (drawn.length > 1) {
    const line = closed ? THREE.LineLoop : THREE.Line;
    creationView.add(new line(new THREE.BufferGeometry().setFromPoints(drawn),
      new THREE.LineBasicMaterial({ color, depthTest: false })));
  }
}

export function drawCreation() {
  if (creationView) { maskGroup.remove(creationView); creationView.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); creationView = null; }
  const c = mk.creating;
  const paths = c?.rings || (c?.pts.length ? [c.pts.map(q => q.p)] : []);
  if (!paths.length) return;
  creationView = new THREE.Group();
  for (const path of paths) creationOutline(path, 0x7de3c2, !!c.rings || path.length === 4);
  if (c.mirror) {
    const points = paths.flat();
    if (c.rings && (points.every(p => p.x > 1e-4) || points.every(p => p.x < -1e-4))) {
      for (const path of paths) creationOutline(path.map(p => mirroredCorner(p)), 0x83b7ff, true);
    } else if (!c.rings) {
      const mid = mk.surface.mid;
      const sides = new Set(points.filter(p => Math.abs(p.x) >= mid).map(p => Math.sign(p.x)));
      if (sides.size === 1) {
        const reflected = c.pts.map(({p, snap}) => Math.abs(p.x) < mid ? onMiddle(p) : mirroredCorner(p, snap));
        creationOutline(reflected, 0x83b7ff, reflected.length === 4);
      }
    }
  }
  creationView.traverse((o) => { o.renderOrder = 9; o.raycast = () => {}; });
  maskGroup.add(creationView);
}

export function stepMasks() {
  if (maskGroup.visible && mk.visDirty && !mk.dirty.size) { mk.visDirty = false; for (const view of mk.views.values()) pointVis(view); }
  if (!maskGroup.visible || !mk.dirty.size) return;
  ensureSurface();
  const touched = new Set();  // points of the rebuilt masks, before and after: a mask sharing one is redrawn too
  const keep = (id) => { for (const k of mk.views.get(id)?.userData.keys || []) touched.add(k); };
  for (const id of mk.dirty) keep(id);
  for (const id of mk.dirty) { const m = maskById(id); if (m) buildMaskView(m); else disposeMaskView(id); }
  for (const id of mk.dirty) keep(id);
  // a list first: rebuilding a view puts it back into mk.views, which a running loop over the Map would visit again
  const also = [...mk.views].filter(([id, view]) => !mk.dirty.has(id) && view.userData.keys
    && [...view.userData.keys].some((k) => touched.has(k))).map(([id]) => id);
  for (const id of also) { const m = maskById(id); if (m) buildMaskView(m); }
  mk.dirty.clear();
}
