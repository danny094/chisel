// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { freeMesh } from './workmode.js';
import { bevelLines } from './bevellines.js';
import { mirrorResult } from './mirrorcheck.js';
import { renderMirror } from './mirrordraw.js';
import { cageTest } from './cagevisibility.js';
import { groupColor } from './facegroups.js';
import { meshForDraw } from './modview.js';
import { drawChecks } from './checkview.js';
import { rigidEnforce } from './rigid.js';
import { blenderPolyfill } from './triangulate.js';
import { dotMaterial } from './dots.js';
import { snap } from '../gizmo.js';
import { isSliver, polesOf } from './quads.js';
import { maskVisible, pointVis } from './snap.js';
import { ekey } from './state.js';
import { extraLift, withPull } from './offset.js';
import { bindingTint } from './bindview.js';
import { refreshSelection } from './selview.js';
import { skinPoint } from './skin.js';
import { surfSnap } from './surface.js';
import { raycaster } from '../notes.js';
import { retire } from './retire.js';
import { key, maskGroup, mk } from '../scene.js';

// ---- drawing: the net's points on the surface, faces and edges as a smooth skin between them (skin.js)
export function disposeMaskView(id) {
  const view = mk.views.get(id);
  if (!view) return;
  maskGroup.remove(view);
  view.traverse((o) => { o.geometry?.dispose(); retire(o.material); });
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
// a face as triangles exactly as Blender splits it, so the drawn surface is Blender's (tests/mask_parity_test.py):
// a quad along 0-2 or 1-3, larger faces with Blender's polyfill (triangulate.js).
export function faceTriangles(m, f) {
  if (f.length === 3) return [[f[0], f[1], f[2]]];
  if (f.length === 4) {  // exactly as Blender splits a quad: along 0-2, or 1-3 when 1 and 3 lie on the same side of 0-2
    const [a, b, c, d] = f.map((i) => m.v[i]);
    const ac = c.clone().sub(a);
    const flip = b.clone().sub(a).cross(ac).dot(d.clone().sub(a).cross(ac)) > 0;
    return flip ? [[f[0], f[1], f[3]], [f[1], f[2], f[3]]] : [[f[0], f[1], f[2]], [f[0], f[2], f[3]]];
  }
  // larger faces exactly as Blender splits them (triangulate.js), in Blender's coordinates
  return blenderPolyfill(f.map((i) => [m.v[i].x, -m.v[i].z, m.v[i].y])).map(([a, b, c]) => [f[a], f[b], f[c]]);
}
export function maskNormals(m) {
  // one side for the whole net (per connected piece): the faces' own normals keep the net's winding, and the model
  // only decides once which side is outside, by a vote of all faces. Deciding per face from the model flipped faces
  // on a rounded edge (a roof rim), so neighbouring points got normals up to 173 degrees apart.
  const vn = m.v.map(() => new THREE.Vector3());
  const sn = [];  // the surface normal under each point, asked once per point (not once per face corner)
  const surfN = (i) => { if (sn[i] === undefined) sn[i] = m.grouped && m.space ? null : surfSnap(m.v[i]).n; return sn[i]; };
  const root = m.v.map((_, i) => i);
  const find = (i) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  for (const f of m.faces) for (const i of f) root[find(i)] = find(f[0]);
  const fn = m.faces.map((f) => faceNewell(m, f));
  const vote = new Map();
  m.faces.forEach((f, k) => {
    const out = new THREE.Vector3();
    for (const i of f) { const s = surfN(i); if (s) out.add(s); }
    const r = find(f[0]);
    vote.set(r, (vote.get(r) || 0) + fn[k].dot(out));
  });
  m.faces.forEach((f, k) => {
    const n = fn[k];
    if ((vote.get(find(f[0])) || 0) < 0) n.negate();
    n.normalize();
    for (const i of f) vn[i].add(n);
  });
  vn.forEach((n, i) => { if (n.lengthSq() < 1e-12) n.copy(surfN(i) || new THREE.Vector3(0, 1, 0)); n.normalize(); });
  // points on the same spot (an edge split with "An gewählten Kanten trennen", two corners snapped together) are
  // one point in Blender: they get one common normal, so a lift ("Abstand") moves them together instead of apart
  const spot = new Map();
  m.v.forEach((p, i) => { const k = pkey(p); (spot.get(k) || spot.set(k, []).get(k)).push(i); });
  for (const ids of spot.values()) {
    if (ids.length < 2) continue;
    const n = ids.reduce((s, i) => s.add(vn[i]), new THREE.Vector3());
    if (n.lengthSq() < 1e-12) n.copy(vn[ids[0]]);
    n.normalize();
    for (const i of ids) vn[i].copy(n);
  }
  let len = 0; let cnt = 0;
  for (const f of m.faces) for (let k = 0; k < f.length; k++) { len += m.v[f[k]].distanceTo(m.v[f[(k + 1) % f.length]]); cnt++; }
  const edge = cnt ? len / cnt : (mk.surface?.r ?? 1) * 0.02;
  // the net is drawn where Blender has it: no lift along the normals (that moved neighbouring points apart where the
  // normals differ); "Vor der Form" keeps it in front along the view rays, which changes no shape. Only the person's
  // own "Abstand" (a shell offset) still lifts it.
  const lift = extraLift();
  return { vn, reach: Math.max(edge * 0.6, (mk.surface?.r ?? 1) * 0.01), lift };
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
// a point at t along edge a-b, exactly where the edge is drawn: projected along the net's normal. The closest
// surface point to the straight line would land beside it on a curved forehead (the line runs under the skin).
export function edgePoint(m, a, b, t, norms = null) {
  if (m.space) return m.v[a].clone().lerp(m.v[b], t);  // "Frei im Raum": on the straight edge, not on the model
  const { vn, reach } = norms || maskNormals(m);
  return projectAlong(m.v[a].clone().lerp(m.v[b], t), vn[a].clone().lerp(vn[b], t), reach, 0);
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
export function sharedLift() { return extraLift(); }  // the same as every other point (maskNormals)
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
    P[i] = p.clone().addScaledVector(vn[i], common - lift);  // drawn at P + vn * lift = the point + normal * common
  });
}

// the smooth skin over a list of triangles, N steps per side (also used for the chosen faces, selview.js)
export function skinGeometry(tris, N, at, colors = null) {
  const pos = [];
  const rgb = [];
  let ti = 0;
  const index = [];
  for (const [ta, tb, tc] of tris) {
    const color = colors?.[ti++];
    const row = [];
    for (let i = 0; i <= N; i++) {
      row.push(pos.length / 3);
      for (let j = 0; j <= N - i; j++) {
        const q = at(ta, tb, tc, 1 - (i + j) / N, i / N, j / N);
        pos.push(q.x, q.y, q.z);
        if (color) rgb.push(color.r,color.g,color.b);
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
  if (colors) g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
  return g;
}

// A visible, unambiguous pick target even when another face covers the
// whole projected polygon. Keep the dot inside concave n-gons as well.
function faceCenter(face, triangles, points) {
  const mean = ids => ids.reduce((p,i) => p.add(points[i]), new THREE.Vector3()).multiplyScalar(1/ids.length);
  if (face.length === 3) return mean(face);
  const center = mean(face);
  const triangle = new THREE.Triangle();
  let largest = 0, inside = null;
  for (const [a,b,c] of triangles) {
    triangle.set(points[a],points[b],points[c]);
    if (triangle.containsPoint(center)) return center;
    const area = triangle.getArea();
    if (area > largest) { largest = area; inside = [a,b,c]; }
  }
  return inside ? mean(inside) : center;
}

export function buildMaskView(base) {
  const scope = base.id === mk.sel && base.isolation;
  const ready = base.groupPreview ? base : meshForDraw(base);
  // Only replace the shaded surface. Control points, wire, visibility tests,
  // hover, face centres and all selection indices stay on the same base mesh.
  const separate = freeMesh(base) && !!mk.sel && ready && ready!==base;
  const m = separate ? base : ready ?? base;
  disposeMaskView(base.id);
  if (ready === base && !freeMesh(m)) rigidEnforce(m);  // rigid points on their planes, new points decided (rigid.js)
  const group = new THREE.Group();
  group.userData.mask = m.id;
  group.userData.preview = ready && ready!==base ? ready : null;
  group.userData.evaluated = m === base ? null : m;
  const sel = m.id === mk.sel;
  const picked = !mk.sel && mk.objSel.has(m.id);  // Object Mode: chosen = orange outline, the active one lighter
  const color = new THREE.Color(m.color);
  const { vn, lift } = maskNormals(m);
  // the points exactly as stored (and as Blender builds the mask object), faces flat between them (skin.js ALPHA)
  const P = m.v.map((p) => p.clone());
  sharedBorder(m, P, vn, lift);
  if (scope) group.userData.scope = scope;
  const faceTris = m.faces.map((f,i) => scope && !scope.f.has(i) ? [] : faceTriangles(m,f));
  const tris = faceTris.flat();
  const polygon = !!m.grouped;
  const seen = new Map();
  const displayed = scope ? m.faces.filter((_,i) => scope.f.has(i)) : m.faces;
  for (const f of displayed) for (let k = 0; k < f.length; k++) {
    const key = ekey(f[k], f[(k + 1) % f.length]);
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  // An open polygon sheet has no solid interior. Both windings are visible,
  // but still depth-tested, even after extruding toward the back.
  group.userData.openSheet = polygon && m.space && [...seen.values()].includes(1);
  const showGroups = polygon && (m.groupPreview || (mk.groupColors ?? true));
  const palette = new Map();
  const colors = showGroups ? faceTris.flatMap((parts,i) => {
    const tone = groupColor(m.faces[i], m.groupPreview?.[i]) || m.color;
    if (!palette.has(tone)) palette.set(tone,new THREE.Color(tone));
    return parts.map(() => palette.get(tone));
  }) : null;
  const N = Math.max(2, Math.min(6, Math.floor(Math.sqrt(40000 / Math.max(tris.length, 1) / 2))));
  const at = (A, B, C, a, b, c) => skinPoint(P[A], P[B], P[C], vn[A], vn[B], vn[C], a, b, c, lift);
  const on = (i) => P[i].clone().addScaledVector(vn[i], lift);  // a point of the net as drawn
  group.userData.skin = { P, vn, lift };  // for previews that have to lie exactly on the drawn net (skinline.js)
  const skin = skinGeometry(tris, polygon ? 1 : N, at, colors);
  const dim = !!mk.sel && !sel;  // Edit Mode: the other masks step back (Blender's "Fade Inactive Geometry")
  if (skin) {
    const fill = new THREE.Mesh(skin, withPull(new THREE.MeshBasicMaterial({ color: showGroups ? 0xffffff : color, vertexColors: showGroups, transparent: !polygon || mk.xray, opacity: polygon && !mk.xray ? 1 : (sel || picked ? 0.5 : 0.38) * (mk.xray ? 0.42 : 1) * (dim ? 0.45 : 1), depthTest: !mk.xray,
      side: polygon && !group.userData.openSheet && !mk.xray ? THREE.FrontSide : THREE.DoubleSide, depthWrite: polygon && !mk.xray, polygonOffset: true, polygonOffsetFactor: polygon ? 1 : -4, polygonOffsetUnits: polygon ? 1 : -600 })));  // wins over skin bumps between samples
    fill.renderOrder = 6;
    group.add(fill);

    if (separate) {
      const resultTris = [], tones = [];
      const local=scope && ready.scope;
      // Ghost neighbours are render-only. Picking, dots and edges use the scoped base above.
      ready.faces.forEach((f,i) => {
        if (local && !local.visible.has(i)) return;
        const tone = new THREE.Color(groupColor(f) || ready.color);
        for (const tri of faceTriangles(ready,f)) { resultTris.push(tri); tones.push(tone); }
      });
      const result = skinGeometry(resultTris,1,(a,b,c,x,y,z) =>
        ready.v[a].clone().multiplyScalar(x).addScaledVector(ready.v[b],y).addScaledVector(ready.v[c],z),
        showGroups ? tones : null);
      if (result) {

        fill.visible=false; // keep it for cageTest; no second layer of faces
        const surface=new THREE.Mesh(result,fill.material.clone());
        surface.renderOrder=fill.renderOrder;
        group.add(surface);
        if (sel) {
          if (local?.dim.size) {
            const triangles=[], hues=[];
            for (const i of local.dim) {
              const face=ready.faces[i], tone=new THREE.Color(groupColor(face)||ready.color);
              for (const tri of faceTriangles(ready,face)) { triangles.push(tri); hues.push(tone); }
            }
            const geo=skinGeometry(triangles,1,(a,b,c,x,y,z)=>
              ready.v[a].clone().multiplyScalar(x).addScaledVector(ready.v[b],y).addScaledVector(ready.v[c],z),
              showGroups?hues:null);
            if (geo) {
              const mat=fill.material.clone();
              Object.assign(mat,{transparent:true,opacity:mk.xray ? .16 : .4,depthWrite:false,side:THREE.DoubleSide});
              const ghost=new THREE.Mesh(geo,mat);
              ghost.name='Bevel neighbours'; ghost.renderOrder=6; group.add(ghost);
            }
          }
          const wires=bevelLines(local ? {...ready,bevel_faces:local.strips} : ready,mk.xray);
          if (wires) group.add(wires);
        }
      }
    }
    if (sel) group.userData.cageVisible = cageTest(fill);
  }
  const inner = [];
  const border = [];
  const steps = Math.max(2, N * 2);
  const epoly = new Map();  // what is drawn is what gets picked: the edges as they lie on the form
  if (!m.isolation) for (const pair of m.wires || []) {
    if (pair.every(i=>m.v[i])) seen.set(pair.join(','),0);
  }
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
  const hot = mk.uvHot === m.id;  // pointed at in the UV view (uvpane.js)
  const lineColor = sel && mk.xray ? new THREE.Color(0xd2dce2) : polygon && !picked ? new THREE.Color(0x343638) : hot ? new THREE.Color(0x7de3c2) : sel ? new THREE.Color(0xffffff) : picked ? new THREE.Color(mk.active === m.id ? 0xffb347 : 0xf06a0f)
    : color.clone().lerp(new THREE.Color(0xffffff), 0.35);
  for (const [arr, op] of [[inner, sel ? 0.55 : picked ? 0.5 : 0.4], [border, sel || picked ? 1 : 0.8]]) {
    if (!arr.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    const lines = new THREE.LineSegments(g, withPull(new THREE.LineBasicMaterial({ color: lineColor, transparent: true, opacity: dim ? op * 0.45 : op, depthTest: !mk.xray })));
    lines.renderOrder = 7;
    group.add(lines);
    if (!mk.xray && !polygon) {  // where a bump of the model rises over the smooth skin, the net still shows, faintly
      const ghost = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: lineColor, transparent: true, opacity: op * 0.22, depthTest: false }));
      ghost.renderOrder = 5;
      group.add(ghost);
    }
  }
  group.userData.vpos = m.v.map((p, i) => on(i));
  if (sel && (mk.xray || polygon)) {
    const centers = [];
    m.faces.forEach((f,i) => { if (!scope || scope.f.has(i)) centers[i]=faceCenter(f,faceTris[i],group.userData.vpos); });
    group.userData.faceCenters = centers;
  }
  if (sel && mk.xray) {
    const dots = new THREE.Points(new THREE.BufferGeometry().setFromPoints(group.userData.faceCenters.filter(Boolean)),
      dotMaterial(0xf4f5fa, 7, { opacity: 0.9 }));
    dots.renderOrder = 8;
    group.userData.faceDots = dots;
    group.add(dots);
  }
  group.userData.keys = new Set(m.v.map(pkey));  // which other masks share points with it (see stepMasks)
  const target = !sel && (mk.sel || mk.creating);  // another mask while one is edited: its points are snap targets
  if (sel || target) {  // anchor points: drawn on top, only those in view (see pointVis)
    const points = new THREE.Points(new THREE.BufferGeometry(), dotMaterial(
      sel ? 0xe6eaee : color.clone().lerp(new THREE.Color(0xffffff), 0.3), sel ? 7 : 5, { opacity: sel ? 0.9 : 0.7 }));
    points.renderOrder = 8;
    group.userData.points = points;
    group.add(points);
  }
  if (sel && m === base && !polygon) bindingTint(group, m, N, at);  // "Glatt" blue, "Frei" violet (bindview.js)
  if (sel) {
    group.userData.selectionContext = { at, on, N: polygon ? 1 : N, epoly };
    refreshSelection(base, group);
  }
  if (sel) {  // the selection: orange like in Blender, filled by pointVis with the points in view
    const sp = new THREE.Points(new THREE.BufferGeometry(), dotMaterial(0xff9a3c, 8));
    sp.renderOrder = 9;
    group.userData.selPoints = sp;
    group.add(sp);
  }
  if (sel) {
    const helpers = group.userData.pointHelpers = [];
    const mark = [m === base ? mk.pick : null].filter((i) => i != null && m.v[i]);
    if (mark.length) {
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.Float32BufferAttribute(mark.flatMap((i) => on(i).toArray()), 3));
      const hp = new THREE.Points(hg, dotMaterial(0x7de3c2, 10));
      hp.renderOrder = 9;
      group.add(hp);
      helpers.push([hp,mark]);
    }
    const marks = [];
    for (const f of displayed) if (f.length !== 4 || isSliver(m, f)) {  // not a quad, or a sliver: a dot in its middle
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
    const rigidIds = m.rigid ? m.v.flatMap((_, i) => m.rigid[i] >= 0 ? [i] : []) : [];
    const rigidPts = rigidIds.flatMap(i => on(i).toArray());
    if (rigidPts.length) {  // rigid points: blue, so it shows what is flat and what follows the form
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(rigidPts, 3));
      const pts = new THREE.Points(g, dotMaterial(0x5aa9ff, 9, { opacity: 0.9 }));
      // Only vertex overlays have point IDs. Yellow face centres use their own depth test.
      helpers.push([pts, rigidIds]);
      pts.renderOrder = 9;
      group.add(pts);
    }
    if (mk.showPoles) {
      const ids = polesOf(m);
      const poles = ids.flatMap((i) => on(i).toArray());
      if (poles.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(poles, 3));
        const pts = new THREE.Points(g, dotMaterial(0xff8a3d, 11, { opacity: 0.85 }));
        helpers.push([pts,ids]);
        pts.renderOrder = 8;
        group.add(pts);
      }
    }
    if (m === base && !scope) drawChecks(group, m, on);  // hits of the "Prüfen" panel
  }
  const reflected=sel && mirrorResult(base);
  if (reflected) renderMirror(group,base,reflected,faceTriangles);
  group.traverse((o) => { o.raycast = () => {}; });
  group.visible = m.id!==mk.presetHidden && maskVisible(m);
  maskGroup.add(group);
  mk.views.set(m.id, group);
  if (sel || target) pointVis(group);
}
