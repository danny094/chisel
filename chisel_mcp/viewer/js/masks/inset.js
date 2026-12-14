// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Inset Faces (I), like Blender's: the chosen faces shrink inwards and a ring of quads fills the gap. Together
// they inset as one region (only its rim gets a ring); "Individual" (I I) gives every face its own ring. The
// topology is that of Extrude Region (extruderegion.js): the rim corners get copies, the faces take them, one quad
// per rim edge. The copies then move inwards in the plane of their faces, "even" like Blender (the width is kept
// at corners). A copy keeps the binding of the corner it came from: on the model, in a protected plane, free, on
// the middle line.
import * as THREE from 'three';
import { groupFaces } from './facegroups.js';
import { extrudeRegion, withMirror } from './extruderegion.js';
import { faceNewell } from './draw.js';
import { edgesOf } from './pick.js';
import { rulePosition } from './formrules.js';
import { planeOf, toPlane } from './rigid.js';
import { smoothPoint } from './smoothbind.js';
import { onMiddle, surfSnap } from './surface.js';
import { ekey } from './state.js';

// per rim corner of a region: the inward direction for a width of 1 (the sum of the rim edges' inward tangents in
// their faces, lengthened so each rim edge moves by exactly the width, Blender's "even offset")
export function rimOffsets(m, faces) {
  const region = new Set(faces);
  const normal = new Map(faces.map((fi) => [fi, faceNewell(m, m.faces[fi]).normalize()]));
  const tangents = new Map();
  for (const [k, fs] of edgesOf(m)) {
    const inside = fs.filter((fi) => region.has(fi));
    if (inside.length !== 1) continue;
    const f = m.faces[inside[0]];
    const [x, y] = k.split(',').map(Number);
    const [a, b] = f[(f.indexOf(x) + 1) % f.length] === y ? [x, y] : [y, x];
    const t = normal.get(inside[0]).clone().cross(m.v[b].clone().sub(m.v[a])).normalize();
    for (const v of [a, b]) (tangents.get(v) || tangents.set(v, []).get(v)).push(t);
  }
  const out = new Map();
  for (const [v, ts] of tangents) {
    const d = ts.reduce((s, t) => s.add(t), new THREE.Vector3());
    if (d.lengthSq() < 1e-20) { out.set(v, d); continue; }
    d.normalize();
    const c = Math.min(...ts.map((t) => t.dot(d)));
    out.set(v, d.multiplyScalar(1 / Math.max(c, 1e-3)));
  }
  return out;
}

/**
 * Inset the faces of m in place (a mirrored mask insets the mirror images too). Returns the plan for setInset:
 * { faces, copies: [{ k, src, base, dir, mid }], frozen } or null when no face is chosen.
 */
export function insetFaces(m, faceIds, individual) {
  const faces = m.mirror ? withMirror(m, faceIds, []).faces : faceIds.slice();
  if (!faces.length) return null;
  // the bindings as they were: the copies follow their corner's rules (a straight chain is not one: the inset
  // leaves it), with the planes fitted once
  const frozen = { ...m, v: m.v.map((p) => p.clone()), faces: m.faces.map((f) => f.slice()),
    form_rules: m.form_rules ? { ...m.form_rules, lines: [] } : null };
  const groups = individual ? faces.map((fi) => [fi]) : [faces];
  const offsets = groups.map((g) => rimOffsets(m, g));
  const nf = m.faces.length;
  const copies = [];
  for (const [n, g] of groups.entries()) {
    const r = extrudeRegion(m, { faces: g, edges: [] }, false);
    if (!r) return null;  // a pinched region is rejected before any copies are made
    for (const [k, src] of r.source) copies.push({ k, src, base: m.v[src].clone(), dir: offsets[n].get(src) || new THREE.Vector3() });
  }
  if (m.mirror) pairMirror(m, copies);
  groupFaces(m,nf);
  inheritRules(m, faces, nf);
  return { faces, copies, frozen };
}

// mirror partners of the copies: the copy of the partner corner whose direction is the mirror image
function pairMirror(m, copies) {
  const bySrc = new Map();
  for (const c of copies) (bySrc.get(c.src) || bySrc.set(c.src, []).get(c.src)).push(c);
  for (const c of copies) {
    const want = new THREE.Vector3(-c.dir.x, c.dir.y, c.dir.z);
    let best = null; let bd = 1e-6;
    for (const o of bySrc.get(m.mir[c.src]) || []) {
      const d = o.dir.distanceTo(want);
      if (d < bd) { bd = d; best = o; }
    }
    m.mir[c.k] = best ? best.k : c.k;
    c.mid = m.mir[c.k] === c.k && Math.abs(c.base.x) < 1e-6;
  }
}

// a ring quad belongs where its inner face belongs: a protected plane or a free face keeps its ring with it
function inheritRules(m, faces, nf) {
  const rules = m.form_rules;
  if (!rules) return;
  const inner = new Map();
  for (const fi of faces) m.faces[fi].forEach((a, k, f) => inner.set(ekey(a, f[(k + 1) % f.length]), fi));
  const free = new Set(rules.free);
  for (let q = nf; q < m.faces.length; q++) {
    const [, , c, d] = m.faces[q];
    const fi = inner.get(ekey(c, d));
    if (fi == null) continue;
    if (free.has(fi)) rules.free.push(q);
    for (const patch of rules.planes) if (patch.includes(fi)) patch.push(q);
  }
}

function bound(m, plan, c, p) {
  const { frozen } = plan;
  if (c.mid) return m.space ? onMiddle(p) : smoothPoint(frozen, c.src, p) || onMiddle(p);
  if (m.space) return p;
  const r = rulePosition(frozen, c.src, p);
  if (r) return r;
  const q = planeOf(frozen, c.src);
  if (q) return toPlane(q, p);
  return smoothPoint(frozen, c.src, p) || surfSnap(p).p;
}

/** the copies at width t (metres), each laid back onto its binding; raw = true: no binding (the Blender test) */
export function setInset(m, plan, t, raw = false) {
  for (const c of plan.copies) {
    const p = c.base.clone().addScaledVector(c.dir, t);
    m.v[c.k].copy(raw ? p : bound(m, plan, c, p));
  }
}
