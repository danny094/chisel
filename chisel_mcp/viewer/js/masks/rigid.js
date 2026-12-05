// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- rigid points (hard surface): a point can belong to a plane instead of the model. A scan or a generated model is
// lumpy, but the side of a gun is flat: "Eben machen" lays the chosen points onto one plane (the best fit, or square
// to an axis like Blender's S X 0) and from then on they stay on it, whatever else happens to the mask; "An die Form
// legen" gives them back to the model. m.rigid[i] = index into m.planes, -1 = on the form, null = not decided yet
// (a point an edit just made). rigidEnforce runs before every drawing and every save: new points between rigid
// points of one plane become rigid themselves (a loop cut, bevel or extrude inside a flat part stays flat), the rest
// go to the form, and every rigid point is put exactly onto its plane.
import * as THREE from 'three';
import { AXIS } from './axis.js';
import { raycaster } from '../notes.js';
import { mirrorX, rayFrom, surfSnap } from './surface.js';

export const isRigid = (m, i) => (m.rigid?.[i] ?? -1) >= 0;
export function toPlane(q, p) { return p.clone().addScaledVector(q.n, -p.clone().sub(q.o).dot(q.n)); }
export function planeOf(m, i) { return isRigid(m, i) ? m.planes[m.rigid[i]] || null : null; }
/** where the mouse ray meets plane q (dragging a rigid point: it slides in its plane), or null */
export function rayOnPlane(ev, q) {
  rayFrom(ev);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(q.n, q.o);
  return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
}

/** plane q carried along by a move f of points (grab, rotate, scale of a whole mask): the normal from two in-plane
 * directions, so a scale along one axis tilts the plane the way it tilts the points on it */
export function movePlane(q, f) {
  const t1 = new THREE.Vector3().crossVectors(q.n, Math.abs(q.n.x) < 0.9 ? AXIS.x : AXIS.y).normalize();
  const t2 = new THREE.Vector3().crossVectors(q.n, t1);
  const o = f(q.o);
  const n = f(q.o.clone().add(t1)).sub(o).cross(f(q.o.clone().add(t2)).sub(o));
  if (n.lengthSq() < 1e-20) return { o, n: q.n.clone() };
  n.normalize();
  return { o, n: n.dot(f(q.o.clone().add(q.n)).sub(o)) < 0 ? n.negate() : n };
}
export const mirrorPlane = (q) => ({ o: mirrorX(q.o), n: new THREE.Vector3(-q.n.x, q.n.y, q.n.z) });
/** the rigid points and planes of `from` appended to `into` (join): `map` = new index in `into` per point of `from` */
export function adoptRigid(into, from, map) {
  if (!from.rigid?.some((r) => r >= 0) && !into.rigid) return;
  into.rigid = into.rigid || into.v.map(() => -1);
  into.planes = into.planes || [];
  const base = into.planes.length;
  into.planes.push(...(from.planes || []).map((q) => ({ o: q.o.clone(), n: q.n.clone() })));
  into.rigid.length = into.v.length;
  map.forEach((k, i) => {
    const r = from.rigid?.[i] ?? -1;
    if (into.rigid[k] == null || into.rigid[k] < 0) into.rigid[k] = r >= 0 ? base + r : (into.rigid[k] ?? -1);
  });
  prune(into);
}

function newell(m, f) {
  const n = new THREE.Vector3();
  f.forEach((a, k) => n.add(m.v[a].clone().cross(m.v[f[(k + 1) % f.length]])));
  return n;
}

export function rigidEnforce(m) {
  if (!m.rigid) return;
  const n = m.v.length;
  m.rigid.length = n;
  for (let i = 0; i < n; i++) if (m.rigid[i] === undefined) m.rigid[i] = null;
  if (m.rigid.some((r) => r == null)) {
    const nb = m.v.map(() => new Set());  // neighbours along edges
    for (const f of m.faces) f.forEach((a, k) => { const b = f[(k + 1) % f.length]; nb[a].add(b); nb[b].add(a); });
    for (let pass = 0; pass < n; pass++) {  // decided points spread over the new ones, ring by ring
      const take = [];
      for (let i = 0; i < n; i++) {
        if (m.rigid[i] != null) continue;
        const kinds = new Set([...nb[i]].map((j) => m.rigid[j]).filter((r) => r != null));
        if (kinds.size) take.push([i, kinds.size === 1 ? [...kinds][0] : -1]);  // one plane around it: on it
      }
      if (!take.length) break;
      for (const [i, r] of take) m.rigid[i] = r;
    }
    for (let i = 0; i < n; i++) if (m.rigid[i] == null) m.rigid[i] = -1;
  }
  m.v.forEach((p, i) => { const q = planeOf(m, i); if (q) p.copy(toPlane(q, p)); });
}

export function prune(m) {  // planes nobody uses go, the indices follow
  const used = [...new Set(m.rigid.filter((r) => r >= 0))].sort((a, b) => a - b);
  const map = new Map(used.map((r, k) => [r, k]));
  m.planes = used.map((r) => m.planes[r]);
  m.rigid = m.rigid.map((r) => (r >= 0 ? map.get(r) : -1));
  if (!m.planes.length) { m.rigid = null; m.planes = []; }
}

/** idx: the points; axis: null = the best plane through them, 'x' / 'y' / 'z' = square to that axis. */
export function flatten(m, idx, axis = null) {
  const sel = [...idx].filter((i) => m.v[i]);
  if (sel.length < 3) return { error: 'few' };
  if (!m.rigid) { m.rigid = m.v.map(() => -1); m.planes = []; }
  rigidEnforce(m);
  const inSel = new Set(sel);
  const c = sel.reduce((a, i) => a.add(m.v[i]), new THREE.Vector3()).multiplyScalar(1 / sel.length);
  const nrm = new THREE.Vector3();
  for (const f of m.faces) if (f.every((i) => inSel.has(i))) nrm.add(newell(m, f));
  if (nrm.lengthSq() < 1e-16) {  // no whole face chosen: the plane through the three points that span the most
    let best = 0;
    for (const a of sel) for (const b of sel) for (const d of sel) {
      const x = m.v[b].clone().sub(m.v[a]).cross(m.v[d].clone().sub(m.v[a]));
      if (x.lengthSq() > best) { best = x.lengthSq(); nrm.copy(x); }
    }
    if (best < 1e-16) return { error: 'line' };
  }
  nrm.normalize();
  if (axis) { const a = AXIS[axis].clone(); nrm.copy(a.dot(nrm) < 0 ? a.negate() : a); }
  const id = m.planes.length;
  m.planes.push({ o: c, n: nrm.clone() });
  for (const i of sel) m.rigid[i] = id;
  if (m.mirror) {  // the partners on the other side get the mirrored plane (a point on the middle keeps this one)
    const twins = sel.map((i) => m.mir[i]).filter((j) => j !== undefined && !inSel.has(j));
    if (twins.length) {
      const id2 = m.planes.length;
      m.planes.push(mirrorPlane(m.planes[id]));
      for (const j of twins) m.rigid[j] = id2;
    }
  }
  prune(m);
  rigidEnforce(m);
  return { count: sel.length };
}

/** the points go back onto the model (organic again) */
export function release(m, idx) {
  if (!m.rigid) return { count: 0 };
  let count = 0;
  const all = new Set([...idx].flatMap((i) => (m.mirror ? [i, m.mir[i]] : [i])));
  for (const i of all) {
    if (!isRigid(m, i)) continue;
    m.rigid[i] = -1;
    m.v[i].copy(surfSnap(m.v[i]).p);
    count++;
  }
  prune(m);
  return { count };
}
