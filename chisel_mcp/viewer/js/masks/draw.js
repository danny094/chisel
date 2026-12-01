// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { dotMaterial } from './dots.js';
import { snap } from '../gizmo.js';
import { isSliver, polesOf } from './cleanup.js';
import { maskVisible, pointVis } from './snap.js';
import { ekey } from './state.js';
import { extraLift, withPull } from './offset.js';
import { drawSelection } from './selview.js';
import { anchors, skinPoint } from './skin.js';
import { surfSnap } from './surface.js';
import { raycaster } from '../notes.js';
import { key, maskGroup, mk } from '../scene.js';

// ---- drawing: the net's points on the surface, faces and edges as a smooth skin between them (skin.js)
export function disposeMaskView(id) {
  const view = mk.views.get(id);
  if (!view) return;
  maskGroup.remove(view);
  view.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  mk.views.delete(id);
}

// Drawing the net on the surface: every sample is projected onto the original ALONG the net's own (smooth)
// normal, like a shrinkwrap in project mode. Snapping to the closest point instead jumps between the two sides of
// a hollow (eyelid / eyeball) and turned edges into zigzags; the noisy normals of a scan did the same to the lift.
export function faceNewell(m, f) {
  const n = new THREE.Vector3();
  for (let k = 0; k < f.length; k++) {
    const a = m.v[f[k]]; const b = m.v[f[(k + 1) % f.length]];
    n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y);
  }
  return n;
}
// a face as triangles that do not overlap, also when it is dented (a point added on an edge makes a 5-gon until
// it is connected): ear clipping in the face's own plane. A fan from the first corner overlapped there.
export function faceTriangles(m, f) {
  if (f.length === 3) return [[f[0], f[1], f[2]]];
  const n = faceNewell(m, f);
  if (n.lengthSq() < 1e-16) return f.slice(1, -1).map((_, t) => [f[0], f[t + 1], f[t + 2]]);
  n.normalize();
  const u = new THREE.Vector3().subVectors(m.v[f[1]], m.v[f[0]]).projectOnPlane(n).normalize();
  const w = n.clone().cross(u);
  const o = m.v[f[0]];
  const pts = f.map((i) => { const d = m.v[i].clone().sub(o); return new THREE.Vector2(d.dot(u), d.dot(w)); });
  const tris = THREE.ShapeUtils.triangulateShape(pts, []);
  if (!tris.length) return f.slice(1, -1).map((_, t) => [f[0], f[t + 1], f[t + 2]]);
  return tris.map(([a, b, c]) => [f[a], f[b], f[c]]);
}
export function maskNormals(m) {
  const vn = m.v.map(() => new THREE.Vector3());
  const sn = [];  // the surface normal under each point, asked once per point (not once per face corner)
  const surfN = (i) => { if (sn[i] === undefined) sn[i] = surfSnap(m.v[i]).n; return sn[i]; };
  for (const f of m.faces) {
    const n = faceNewell(m, f);
    const out = new THREE.Vector3();  // the surface says which side is outside (the winding should agree)
    for (const i of f) { const s = surfN(i); if (s) out.add(s); }
    if (out.lengthSq() > 0 && n.dot(out) < 0) n.negate();
    n.normalize();
    for (const i of f) vn[i].add(n);
  }
  vn.forEach((n, i) => { if (n.lengthSq() < 1e-12) n.copy(surfN(i) || new THREE.Vector3(0, 1, 0)); n.normalize(); });
  let len = 0; let cnt = 0;
  for (const f of m.faces) for (let k = 0; k < f.length; k++) { len += m.v[f[k]].distanceTo(m.v[f[(k + 1) % f.length]]); cnt++; }
  const edge = cnt ? len / cnt : mk.surface.r * 0.02;
  // how far the drawing floats over the surface: a small share of the net's own mesh size. A fixed share of the
  // model size (3 mm on a figure) made fine nets at an eyelid look shifted along the tilted normal.
  const lift = Math.min(mk.surface.lift, Math.max(edge * 0.03, mk.surface.r * 0.0003)) + extraLift();
  return { vn, reach: Math.max(edge * 0.6, mk.surface.r * 0.01), lift };
}
// Every sample of the net is laid onto the original ALONG the net's own smooth normal (a shrinkwrap in project
// mode): it follows the form, and unlike "closest point" it cannot jump between the two sides of a hollow
// (eyelid / eyeball), which made the zigzags of 0.20.0. Flat faces (0.20.1) floated over curved parts instead.
export const _pdir = new THREE.Vector3();
export function projectAlong(q, dir, reach, lift = mk.surface.lift) {
  const s = mk.surface;
  _pdir.copy(dir).normalize();
  raycaster.set(q.clone().addScaledVector(_pdir, reach), _pdir.clone().negate());
  raycaster.near = 0;
  raycaster.far = reach * 2;
  raycaster.firstHitOnly = false;
  const hits = s.geo.boundsTree ? raycaster.intersectObject(s.mesh, false) : [];
  raycaster.near = 0;
  raycaster.far = Infinity;
  let best = null; let bd = Infinity;
  for (const h of hits) { const d = Math.abs(h.distance - reach); if (d < bd) { bd = d; best = h.point; } }
  // a ray along a tilted normal can graze past the form and hit something behind (the cheek next to the nose):
  // that drew wild white strokes. A hit much farther away than the closest surface point is not trusted.
  const near = surfSnap(q).p;
  if (best && best.distanceTo(q) > Math.max(near.distanceTo(q) * 2.5, reach * 0.25)) best = null;
  return (best ? best.clone() : near).addScaledVector(_pdir, lift);
}
export function draped(p) {  // a point on the surface, lifted a little (creation preview)
  const s = surfSnap(p);
  if (s.n) s.p.addScaledVector(s.n, mk.surface.lift);
  return s.p;
}

// A point that two masks share (snapped onto each other) has to be drawn at ONE spot by both. Each mask lays its
// points onto the form along its own normal and lifts them by its own amount; at a crease (roof under a beam) those
// normals differ by up to 80 degrees, so the same point was drawn millimetres apart in the two masks and their
// borders overlapped. A shared point now uses what does not depend on the mask: the model's closest point, the
// model's normal there and one common lift. Edges between two shared points then run the same way in both masks.
export const pkey = (v) => `${v.x.toFixed(6)},${v.y.toFixed(6)},${v.z.toFixed(6)}`;
export function sharedLift() { return Math.min(mk.surface.lift, mk.surface.r * 0.002) + extraLift(); }
function sharedBorder(m, P, vn, lift) {
  const other = new Set();
  for (const o of mk.list) if (o.id !== m.id) for (const q of o.v) other.add(pkey(q));
  if (!other.size) return;
  const common = sharedLift();
  m.v.forEach((p, i) => {
    if (!other.has(pkey(p))) return;
    const s = surfSnap(p);
    if (!s.n) return;
    vn[i] = s.n.clone().normalize();
    P[i] = s.p.addScaledVector(vn[i], common - lift);  // drawn at P + vn * lift = surface + normal * common
  });
}

// the smooth skin over a list of triangles, N steps per side (also used for the chosen faces, selview.js)
export function skinGeometry(tris, N, at) {
  const pos = [];
  const index = [];
  for (const [ta, tb, tc] of tris) {
    const row = [];
    for (let i = 0; i <= N; i++) {
      row.push(pos.length / 3);
      for (let j = 0; j <= N - i; j++) {
        const q = at(ta, tb, tc, 1 - (i + j) / N, i / N, j / N);
        pos.push(q.x, q.y, q.z);
      }
    }
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N - i; j++) {
        const p0 = row[i] + j; const p1 = row[i + 1] + j; const p2 = p0 + 1;
        index.push(p0, p1, p2);
        if (j < N - i - 1) index.push(p2, p1, p1 + 1);
      }
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

export function buildMaskView(m) {
  disposeMaskView(m.id);
  const group = new THREE.Group();
  group.userData.mask = m.id;
  const sel = m.id === mk.sel;
  const picked = !mk.sel && mk.objSel.has(m.id);  // Object Mode: chosen = orange outline, the active one lighter
  const color = new THREE.Color(m.color);
  const { vn, reach, lift } = maskNormals(m);
  // only the points lie on the form (one query each, cached); faces and edges are a smooth skin between them
  const P = anchors(m, vn, (p, n) => projectAlong(p, n, reach, 0)).slice();
  sharedBorder(m, P, vn, lift);
  const tris = m.faces.flatMap((f) => faceTriangles(m, f));
  const N = Math.max(2, Math.min(6, Math.floor(Math.sqrt(40000 / Math.max(tris.length, 1) / 2))));
  const at = (A, B, C, a, b, c) => skinPoint(P[A], P[B], P[C], vn[A], vn[B], vn[C], a, b, c, lift);
  const on = (i) => P[i].clone().addScaledVector(vn[i], lift);  // a point of the net as drawn
  const skin = skinGeometry(tris, N, at);
  const dim = !!mk.sel && !sel;  // Edit Mode: the other masks step back (Blender's "Fade Inactive Geometry")
  if (skin) {
    const fill = new THREE.Mesh(skin, withPull(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: (sel || picked ? 0.5 : 0.38) * (mk.xray ? 0.6 : 1) * (dim ? 0.45 : 1), depthTest: !mk.xray,
      side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -600 })));  // wins over skin bumps between samples
    fill.renderOrder = 6;
    group.add(fill);
  }
  const seen = new Map();
  for (const f of m.faces) for (let k = 0; k < f.length; k++) {
    const key = ekey(f[k], f[(k + 1) % f.length]);
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  const inner = [];
  const border = [];
  const steps = Math.max(2, N * 2);
  const epoly = new Map();  // what is drawn is what gets picked: the edges as they lie on the form
  for (const [key, count] of seen) {
    const [ea, eb] = key.split(',').map(Number);
    const out = count === 1 ? border : inner;
    let prev = on(ea);
    const line = [prev];
    for (let k = 1; k <= steps; k++) {
      const q = at(ea, eb, eb, 1 - k / steps, k / steps, 0);  // the same skin as the fill along this edge
      out.push(prev.x, prev.y, prev.z, q.x, q.y, q.z);
      line.push(q);
      prev = q;
    }
    epoly.set(key, { a: ea, b: eb, line, border: count === 1 });
  }
  group.userData.epoly = epoly;
  const lineColor = sel ? new THREE.Color(0xffffff) : picked ? new THREE.Color(mk.active === m.id ? 0xffb347 : 0xf06a0f)
    : color.clone().lerp(new THREE.Color(0xffffff), 0.35);
  for (const [arr, op] of [[inner, sel ? 0.55 : picked ? 0.5 : 0.4], [border, sel || picked ? 1 : 0.8]]) {
    if (!arr.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    const lines = new THREE.LineSegments(g, withPull(new THREE.LineBasicMaterial({ color: lineColor, transparent: true, opacity: dim ? op * 0.45 : op, depthTest: !mk.xray })));
    lines.renderOrder = 7;
    group.add(lines);
    if (!mk.xray) {  // where a bump of the model rises over the smooth skin, the net still shows, faintly
      const ghost = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: lineColor, transparent: true, opacity: op * 0.22, depthTest: false }));
      ghost.renderOrder = 5;
      group.add(ghost);
    }
  }
  group.userData.vpos = m.v.map((p, i) => on(i));
  group.userData.keys = new Set(m.v.map(pkey));  // which other masks share points with it (see stepMasks)
  const target = !sel && (mk.sel || mk.creating);  // another mask while one is edited: its points are snap targets
  if (sel || target) {  // anchor points: drawn on top, only those in view (see pointVis)
    const points = new THREE.Points(new THREE.BufferGeometry(), dotMaterial(
      sel ? 0xe6eaee : color.clone().lerp(new THREE.Color(0xffffff), 0.3), sel ? 7 : 5, { opacity: sel ? 0.9 : 0.7 }));
    points.renderOrder = 8;
    group.userData.points = points;
    group.add(points);
  }
  if (sel) drawSelection(group, m, { at, on, N, epoly });  // chosen / hovered edges and faces (Kante, Fläche)
  if (sel) {  // the selection: orange like in Blender, filled by pointVis with the points in view
    const sp = new THREE.Points(new THREE.BufferGeometry(), dotMaterial(0xff9a3c, 8));
    sp.renderOrder = 9;
    group.userData.selPoints = sp;
    group.add(sp);
  }
  if (sel) {
    const mark = [mk.pick, mk.selMode === 'v' ? mk.hover?.i : null].filter((i) => i != null && m.v[i]);
    if (mark.length) {
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.Float32BufferAttribute(mark.flatMap((i) => on(i).toArray()), 3));
      const hp = new THREE.Points(hg, dotMaterial(0x7de3c2, 10));
      hp.renderOrder = 9;
      group.add(hp);
    }
    const marks = [];
    for (const f of m.faces) if (f.length !== 4 || isSliver(m, f)) {  // not a quad, or a sliver: a dot in its middle
      const c = f.reduce((a, i) => a.add(m.v[i]), new THREE.Vector3()).multiplyScalar(1 / f.length);
      marks.push(...draped(c).toArray());
    }
    if (marks.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(marks, 3));
      const pts = new THREE.Points(g, dotMaterial(0xf2c94c, 7, { depthTest: true }));
      pts.renderOrder = 9;
      group.add(pts);
    }
    if (mk.showPoles) {
      const poles = polesOf(m).flatMap((i) => on(i).toArray());
      if (poles.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(poles, 3));
        const pts = new THREE.Points(g, dotMaterial(0xff8a3d, 11, { opacity: 0.85 }));
        pts.renderOrder = 8;
        group.add(pts);
      }
    }
  }
  group.traverse((o) => { o.raycast = () => {}; });
  group.visible = maskVisible(m);
  maskGroup.add(group);
  mk.views.set(m.id, group);
  if (sel || target) pointVis(group);
}
