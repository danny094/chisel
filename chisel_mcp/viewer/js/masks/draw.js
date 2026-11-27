// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { dotMaterial } from './dots.js';
import { snap } from '../gizmo.js';
import { isSliver, polesOf } from './cleanup.js';
import { maskVisible, pointVis } from './snap.js';
import { ekey } from './state.js';
import { surfSnap } from './surface.js';
import { raycaster } from '../notes.js';
import { key, maskGroup, mk } from '../scene.js';

// ---- drawing: faces fanned into triangles, each subdivided and every sample snapped onto the surface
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
  for (const f of m.faces) {
    const n = faceNewell(m, f);
    const out = new THREE.Vector3();  // the surface says which side is outside (the winding should agree)
    for (const i of f) { const s = surfSnap(m.v[i]); if (s.n) out.add(s.n); }
    if (out.lengthSq() > 0 && n.dot(out) < 0) n.negate();
    n.normalize();
    for (const i of f) vn[i].add(n);
  }
  vn.forEach((n, i) => { if (n.lengthSq() < 1e-12) n.copy(surfSnap(m.v[i]).n || new THREE.Vector3(0, 1, 0)); n.normalize(); });
  let len = 0; let cnt = 0;
  for (const f of m.faces) for (let k = 0; k < f.length; k++) { len += m.v[f[k]].distanceTo(m.v[f[(k + 1) % f.length]]); cnt++; }
  const edge = cnt ? len / cnt : mk.surface.r * 0.02;
  // how far the drawing floats over the surface: a small share of the net's own mesh size. A fixed share of the
  // model size (3 mm on a figure) made fine nets at an eyelid look shifted along the tilted normal.
  const lift = Math.min(mk.surface.lift, Math.max(edge * 0.03, mk.surface.r * 0.0003));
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

export function buildMaskView(m) {
  disposeMaskView(m.id);
  const group = new THREE.Group();
  group.userData.mask = m.id;
  const sel = m.id === mk.sel;
  const color = new THREE.Color(m.color);
  const { vn, reach, lift } = maskNormals(m);
  let triCount = 0;
  const tris = m.faces.flatMap((f) => faceTriangles(m, f));
  triCount = tris.length;
  const budget = mk.drag ? 2500 : 9000;  // coarser while dragging, full quality when the step is done
  const N = Math.max(1, Math.min(5, Math.floor(Math.sqrt(budget / Math.max(triCount, 1) / 2))));
  const on = (p, dir) => projectAlong(p, dir, reach, lift);  // points and edges: right on the form
  const onFill = on;  // the colour lies exactly where net and points are (a strong depth bias keeps skin bumps under it)
  const pos = [];
  const index = [];
  for (const tri of tris) {
    {
      const A = m.v[tri[0]]; const B = m.v[tri[1]]; const C = m.v[tri[2]];
      const nA = vn[tri[0]]; const nB = vn[tri[1]]; const nC = vn[tri[2]];
      const row = [];
      for (let i = 0; i <= N; i++) {
        row.push(pos.length / 3);
        for (let j = 0; j <= N - i; j++) {
          const a = 1 - (i + j) / N; const b = i / N; const c = j / N;
          const q = onFill(new THREE.Vector3().addScaledVector(A, a).addScaledVector(B, b).addScaledVector(C, c),
            new THREE.Vector3().addScaledVector(nA, a).addScaledVector(nB, b).addScaledVector(nC, c));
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
  }
  if (pos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(index);
    const fill = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: (sel ? 0.5 : 0.38) * (mk.xray ? 0.6 : 1), depthTest: !mk.xray,
      side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -600 }));  // wins over skin bumps between samples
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
    let prev = on(m.v[ea], vn[ea]);
    const line = [prev];
    for (let k = 1; k <= steps; k++) {
      const q = on(m.v[ea].clone().lerp(m.v[eb], k / steps), vn[ea].clone().lerp(vn[eb], k / steps));
      out.push(prev.x, prev.y, prev.z, q.x, q.y, q.z);
      line.push(q);
      prev = q;
    }
    epoly.set(key, { a: ea, b: eb, line, border: count === 1 });
  }
  group.userData.epoly = epoly;
  const lineColor = sel ? new THREE.Color(0xffffff) : color.clone().lerp(new THREE.Color(0xffffff), 0.35);
  for (const [arr, op] of [[inner, sel ? 0.55 : 0.4], [border, sel ? 1 : 0.8]]) {
    if (!arr.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: lineColor, transparent: true, opacity: op, depthTest: !mk.xray }));
    lines.renderOrder = 7;
    group.add(lines);
  }
  group.userData.vpos = m.v.map((p, i) => on(p, vn[i]));
  const target = !sel && (mk.sel || mk.creating);  // another mask while one is edited: its points are snap targets
  if (sel || target) {  // anchor points: drawn on top, only those in view (see pointVis)
    const points = new THREE.Points(new THREE.BufferGeometry(), dotMaterial(
      sel ? 0xe6eaee : color.clone().lerp(new THREE.Color(0xffffff), 0.3), sel ? 7 : 5, { opacity: sel ? 0.9 : 0.7 }));
    points.renderOrder = 8;
    group.userData.points = points;
    group.add(points);
  }
  if (sel) {  // the selection: orange like in Blender, filled by pointVis with the points in view
    const sp = new THREE.Points(new THREE.BufferGeometry(), dotMaterial(0xff9a3c, 8));
    sp.renderOrder = 9;
    group.userData.selPoints = sp;
    group.add(sp);
  }
  if (sel) {
    const mark = [mk.pick, mk.hover?.i].filter((i) => i != null && m.v[i]);
    if (mark.length) {
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.Float32BufferAttribute(mark.flatMap((i) => on(m.v[i], vn[i]).toArray()), 3));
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
      const poles = polesOf(m).flatMap((i) => on(m.v[i], vn[i]).toArray());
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
