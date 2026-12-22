// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { copyGroup, groupIds, readGroups } from './facegroups.js';
import { interiorDiagonal } from './triangulate.js';
import { freeMesh } from './workmode.js';
import { trackRules } from './ruletracking.js';
import { trackMods } from './modifiers.js';
import { rulePosition } from './formrules.js';
import { snap } from '../gizmo.js';
import { edgesOf } from './pick.js';
import { snapPoint } from './snap.js';
import { ekey } from './state.js';
import { planeOf, toPlane } from './rigid.js';
import { isMid, mirrorX, onMiddle, surfSnap } from './surface.js';
import { drop } from '../references.js';
import { mk } from '../scene.js';

// ---- edits (all keep the mirror partners in step when "Spiegeln" is on)
export const snapshot = (m) => ({ wires:structuredClone(m.wires || []), edit_guard:structuredClone(m.edit_guard || null), object_rotation:m.object_rotation?.slice() ?? null, object_origin: m.object_origin?.slice() ?? null, mirror: !!m.mirror, form_rules: structuredClone(m.form_rules || null), v: m.v.map((p) => p.clone()), face_groups: groupIds(m), faces: m.faces.map((f) => f.slice()), mir: m.mir.slice(), cutVerts: [...(m.cutVerts || [])],
  rigid: m.rigid ? m.rigid.slice() : null, planes: (m.planes || []).map((q) => ({ o: q.o.clone(), n: q.n.clone() })),
  modifiers: structuredClone(m.modifiers || []), straight: m.straight || null, smooth: structuredClone(m.smooth || null), space: !!m.space });
export function restore(m, s) {
  if ('wires' in s) m.wires=structuredClone(s.wires);
  if ('edit_guard' in s) m.edit_guard=structuredClone(s.edit_guard);
  if ('object_rotation' in s) m.object_rotation=s.object_rotation?.slice() ?? null;
  if ('object_origin' in s) m.object_origin=s.object_origin?.slice() ?? null;
  if ('mirror' in s) m.mirror=s.mirror;
  m.form_rules = structuredClone(s.form_rules || null);
  m.v = s.v.map((p) => p.clone()); m.faces = s.faces.map((f) => f.slice()); m.mir = s.mir.slice(); m.cutVerts = new Set(s.cutVerts);
  readGroups(m,s.face_groups);
  m.rigid = s.rigid ? s.rigid.slice() : null; m.planes = (s.planes || []).map((q) => ({ o: q.o.clone(), n: q.n.clone() }));
  if (s.modifiers) m.modifiers = structuredClone(s.modifiers);
  if ('straight' in s) m.straight = s.straight;
  if ('smooth' in s) m.smooth = structuredClone(s.smooth);
  if ('space' in s) m.space = s.space;
  trackMods(m);
  trackRules(m,s);
}
export function pushHistory(m, snap) {
  const h = mk.history.get(m.id) || [];
  if (m.isolation || m.edit_guard || snap.wires?.length) {
    m.checkStep = snap.faces && !snap.groupsOnly && !snap.modifiersOnly ? snap : null;
  }
  h.push(snap);
  if (h.length > 100) h.shift();
  mk.history.set(m.id, h);
  mk.future?.delete(m.id);  // a new step drops what was undone
}

export function moveVertex(m, i, p) {
  const j = m.mir[i];
  if (m.mirror && isMid(m, i)) { m.v[i].copy(onMiddle(p)); return; }
  m.v[i].copy(rulePosition(m,i,p) || p);
  if (m.mirror && j !== i) {
    const twin = mirrorX(m.v[i]);
    m.v[j].copy(rulePosition(m,j,twin) || (planeOf(m,j) ? toPlane(planeOf(m,j),twin) : surfSnap(twin).p));
  }  // a rigid partner stays on its plane
}

export function hasEdge(m, a, b) {
  return m.faces.some((f) => f.some((x, k) => { const y = f[(k + 1) % f.length]; return (x === a && y === b) || (x === b && y === a); }));
}
export function addOnEdge(m, a, b, p) {
  const k = m.v.length;
  m.v.push(p);
  m.mir.push(k);
  if (m.cutVerts?.has(a) && m.cutVerts.has(b) && edgesOf(m).get(ekey(a, b))?.length === 1) m.cutVerts.add(k);
  for (const f of m.faces) {
    for (let q = 0; q < f.length; q++) {
      const x = f[q]; const y = f[(q + 1) % f.length];
      if ((x === a && y === b) || (x === b && y === a)) { f.splice(q + 1, 0, k); break; }
    }
  }
  return k;
}
export function insertOnEdge(m, a, b, p) {
  const ma = m.mir[a]; const mb = m.mir[b];
  if (m.mirror && ma === b && mb === a) return addOnEdge(m, a, b, onMiddle(p));  // an edge across the middle
  const k = addOnEdge(m, a, b, p);
  if (m.mirror && !(ma === a && mb === b) && ekey(ma, mb) !== ekey(a, b) && hasEdge(m, ma, mb)) {
    const k2 = addOnEdge(m, ma, mb, surfSnap(mirrorX(p)).p);
    m.mir[k] = k2; m.mir[k2] = k;
  }
  return k;
}

export function orientedEdge(m, a, b) {  // in the order its face walks it
  for (const f of m.faces) for (let q = 0; q < f.length; q++) {
    const x = f[q]; const y = f[(q + 1) % f.length];
    if (x === a && y === b) return [a, b];
    if (x === b && y === a) return [b, a];
  }
  return [a, b];
}
export function startExtrude(m, a0, b0, start) {
  const edges = edgesOf(m);
  const [a, b] = orientedEdge(m, a0, b0);
  const ma = m.mir[a]; const mb = m.mir[b];
  const push = (p) => { const k = m.v.length; m.v.push(p.clone()); m.mir.push(k); return k; };
  const a2 = push(m.v[a]); const b2 = push(m.v[b]);
  m.faces.push([b, a, a2, b2]);
  // a corner on the middle line grows a new corner on the middle line, shared with the mirrored side
  const mid = new Set();
  if (m.mirror && isMid(m, a)) mid.add(a2);
  if (m.mirror && isMid(m, b)) mid.add(b2);
  const ex = { a, b, a2, b2, va: m.v[a].clone(), vb: m.v[b].clone(), start, cross: false, mid };
  if (m.mirror) {
    if (ma === b && mb === a) { ex.cross = true; m.mir[a2] = b2; m.mir[b2] = a2; }
    else if (mid.size < 2 && ekey(ma, mb) !== ekey(a, b) && (edges.get(ekey(ma, mb)) || []).length === 1) {
      const [pa, pb] = orientedEdge(m, ma, mb);
      const twin = (x) => (x === a ? a2 : x === b ? b2 : -1);  // the partner of a middle corner is itself
      const newFor = (x, partner) => (mid.has(twin(x)) ? twin(x) : (() => { const k = push(m.v[x]); m.mir[k] = partner; m.mir[partner] = k; return k; })());
      const pa2 = newFor(pa, pa === ma ? a2 : b2);
      const pb2 = newFor(pb, pb === mb ? b2 : a2);
      m.faces.push([pb, pa, pa2, pb2]);
    }
  }
  return ex;
}
export function dragExtrude(m, ex, p) {
  const d = p.clone().sub(ex.start);
  const place = (k, from) => m.v[k].copy(ex.mid.has(k) ? onMiddle(from.clone().add(d)) : surfSnap(from.clone().add(d)).p);
  place(ex.a2, ex.va);
  if (ex.cross) { m.v[ex.b2].copy(surfSnap(mirrorX(m.v[ex.a2])).p); return; }
  place(ex.b2, ex.vb);
  if (!m.mirror) return;
  for (const k of [ex.a2, ex.b2]) if (m.mir[k] !== k) m.v[m.mir[k]].copy(surfSnap(mirrorX(m.v[k])).p);
}

// Knife and quad repair already identify their split inside a larger operation.
function findSplit(m, i, j, unique=false) {
  let plan=null;
  for (let fi = 0; fi < m.faces.length; fi++) {
    const f = m.faces[fi];
    const p = f.indexOf(i); const q = f.indexOf(j);
    if (p < 0 || q < 0 || p === q) continue;
    const n = f.length;
    if ((p + 1) % n === q || (q + 1) % n === p) {
      if (unique) return null;
      continue;
    }
    if (plan) return null;
    plan = { fi, lo: Math.min(p, q), hi: Math.max(p, q) };
    if (!unique) break;
  }
  return plan;
}

export function planConnect(m, i, j) {
  if (m.wires?.some(([a,b])=>ekey(a,b)===ekey(i,j))) return null;
  const free=freeMesh(m);
  const plan=findSplit(m,i,j,free);
  if (!plan || !free) return plan;
  const {fi,lo,hi}=plan;
  if (m.form_rules?.free?.includes(fi) || m.form_rules?.planes?.some(ids=>ids.includes(fi))) return null;
  const points=m.faces[fi].map(k=>{const p=m.v[k];return [p.x,-p.z,p.y];});
  return interiorDiagonal(points,lo,hi) ? plan : null;
}

export function splitFace(m, i, j, plan=findSplit(m,i,j)) {
  if (!plan) return false;
  const { fi, lo, hi } = plan;
  const f = m.faces[fi];
  m.faces.splice(fi, 1, copyGroup(f,f.slice(lo, hi + 1)), copyGroup(f,[...f.slice(hi), ...f.slice(0, lo + 1)]));
  return true;
}
export function connectPoints(m, i, j) {
  if (!splitFace(m, i, j, planConnect(m,i,j))) return false;
  const pi = m.mir[i]; const pj = m.mir[j];
  if (m.mirror && !(pi === i && pj === j) && ekey(pi, pj) !== ekey(i, j)) splitFace(m, pi, pj);
  return true;
}

export function compact(m, used = new Set(m.faces.flat())) {
  const map = new Map();
  const v = [];
  m.v.forEach((p, i) => { if (used.has(i)) { map.set(i, v.length); v.push(p); } });
  const mir = [];
  m.v.forEach((_, i) => { if (map.has(i)) mir[map.get(i)] = map.has(m.mir[i]) ? map.get(m.mir[i]) : map.get(i); });
  m.faces = m.faces.map((f) => copyGroup(f,f.map((i) => map.get(i))));
  if (m.rigid) {  // rigid points keep their plane over the renumbering
    const r = [];
    m.v.forEach((_, i) => { if (map.has(i)) r[map.get(i)] = m.rigid[i] ?? null; });
    m.rigid = r;
  }
  if (m.cutVerts?.size) m.cutVerts = new Set([...m.cutVerts].filter(i => map.has(i)).map(i => map.get(i)));
  m.v = v;
  m.mir = mir;
}
export function compactKeep(m, ...sets) {  // compact, and carry the given Sets of point indices over the renumbering
  const used = new Set(m.faces.flat());
  const rank = new Map();
  m.v.forEach((_, i) => { if (used.has(i)) rank.set(i, rank.size); });
  for (const set of sets) {
    if (!set) continue;
    const kept = [...set].filter((i) => rank.has(i)).map((i) => rank.get(i));
    set.clear();
    kept.forEach((i) => set.add(i));
  }
  compact(m);
}
export function cleanFaces(m) {
  m.faces = m.faces.map((f) => {
    const out = [];
    for (const i of f) if (out[out.length - 1] !== i && !out.includes(i)) out.push(i);
    return copyGroup(f,out);
  }).filter((f) => f.length >= 3);
}
export function deleteVertex(m, i) {
  const gone = new Set([i]);
  if (m.mirror) gone.add(m.mir[i]);
  m.faces = m.faces.map((f) => copyGroup(f,f.filter((x) => !gone.has(x))));
  cleanFaces(m);
  compact(m);
}
export function mergeVertex(m, i, j, tidy = true) {  // i dropped onto j (tidy=false: several merges, compact once after)
  const pi = m.mir[i]; const pj = m.mir[j];
  const swap = (from, to) => { m.faces = m.faces.map((f) => copyGroup(f, f.map((x) => (x === from ? to : x)))); };
  if (m.cutVerts?.has(i)) m.cutVerts.add(j);  // an explicit merge carries the surviving point's protection
  swap(i, j);
  if (m.mirror && pi === j && pj === i) {  // two partners merged: one point on the middle
    m.v[j].copy(onMiddle(m.v[j]));
    m.mir[j] = j;
  } else if (m.mirror && pi !== i && pi !== pj) swap(pi, pj);
  cleanFaces(m);
  if (tidy) compact(m);
}

export const snapOwnOrOther = (m, k, skip) => snapPoint(m, k, skip);  // own points (merge) and other masks alike
export function mergeOwn(m, snaps) {  // drop: merge every own snap (indices stay valid until the single compact)
  const todo = snaps.filter((sn) => sn && sn.own && sn.k !== sn.i && !m.cutVerts?.has(sn.k) && !m.cutVerts?.has(sn.i));
  if (!todo.length) return false;
  for (const sn of todo) mergeVertex(m, sn.k, sn.i, false);
  compact(m);
  return true;
}

// pair up points that already sit mirrored (after "Spiegeln" is switched on for an existing net)
export function autoPair(m) {
  const s = mk.surface;
  if (!s) return;
  for (let i = 0; i < m.v.length; i++) {
    if (m.mir[i] !== i) continue;
    if (Math.abs(m.v[i].x) < s.mid) { m.v[i].copy(onMiddle(m.v[i])); continue; }
    const want = mirrorX(m.v[i]);
    let best = -1; let bd = s.r * 0.02;
    for (let j = 0; j < m.v.length; j++) {
      if (j === i || m.mir[j] !== j) continue;
      const d = m.v[j].distanceTo(want);
      if (d < bd) { bd = d; best = j; }
    }
    if (best >= 0) { m.mir[i] = best; m.mir[best] = i; }
  }
}
