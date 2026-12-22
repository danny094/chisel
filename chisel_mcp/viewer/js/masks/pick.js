// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { baseElement, previewInput } from './modview.js';
import { faceTriangles } from './draw.js';
import { inView, pointVis } from './snap.js';
import { surfaceHit } from './surface.js';
import { ekey } from './state.js';
import { camera, fold, fovScale, key, mk, renderer } from '../scene.js';

// ---- picking in screen space (the points are small; a ray would rarely hit one)
// The canvas rectangle is read once per task: a hover projects hundreds of points, and every
// getBoundingClientRect() asked the layout again. Nothing in one synchronous pick moves the canvas.
let rectNow = null;
function canvasRect() {
  if (!rectNow) { rectNow = renderer.domElement.getBoundingClientRect(); queueMicrotask(() => { rectNow = null; }); }
  return rectNow;
}
export function screenOf(p) {
  const rect = canvasRect();
  const v = p.clone().project(camera);
  return [rect.left + (v.x + 1) / 2 * rect.width, rect.top + (1 - v.y) / 2 * rect.height, v.z];
}
function rawVertex(e, m, skip = -1, radius = 14) {
  if (!m) return -1;
  const view = mk.views.get(m.id);
  if (mk.visDirty && view) pointVis(view);
  const vpos = view?.userData.vpos?.length === m.v.length ? view.userData.vpos : m.v;
  const vis = view?.userData.vis?.length === m.v.length ? view.userData.vis : null;
  let best = -1; let bd = radius; let depth = Infinity;
  vpos.forEach((p, i) => {
    if (i === skip || (vis && !vis[i]) || (m.isolation && !m.isolation.v.has(i))) return;
    const [x, y, z] = screenOf(p);
    if (z < -1 || z > 1) return;
    const d = Math.hypot(x - e.clientX, y - e.clientY);
    if (d < bd || (mk.xray && d === bd && z < depth)) { bd = d; depth = z; best = i; }
  });
  return best;
}
export function edgesOf(m) {
  const map = new Map();
  for (const pair of m.wires || []) map.set(pair.join(','), []);
  m.faces.forEach((f, fi) => {
    for (let k = 0; k < f.length; k++) {
      const key = ekey(f[k], f[(k + 1) % f.length]);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(fi);
    }
  });
  return map;
}
export function pickBridgeEdge(e,m) {
  const hits=[];
  const edge=rawEdge(e,m,hits);
  if (edge && hits.some(h=>h.d<edge.distance+.75 && (h.a!==edge.a || h.b!==edge.b)))
    return {ambiguous:true};
  return edge;
}
function rawEdge(e, m, hits=null) {
  if (!m) return null;
  const epoly = mk.views.get(m.id)?.userData.epoly;
  if (!epoly) return null;
  let best = null; let bd = 9; let depth = Infinity;
  for (const { a, b, line, border } of epoly.values()) {
    if (!m.v[a] || !m.v[b]) continue;
    const sc = line.map(screenOf);
    const n = line.length - 1;
    for (let k = 0; k < n; k++) {
      const [ax, ay, az] = sc[k]; const [bx, by, bz] = sc[k + 1];
      if (az > 1 || bz > 1) continue;
      const dx = bx - ax; const dy = by - ay;
      const u = Math.max(0, Math.min(1, ((e.clientX - ax) * dx + (e.clientY - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + u * dx - e.clientX, ay + u * dy - e.clientY);
      const t = (k + u) / n;
      const z = az + (bz - az) * u;
      if (hits && border && d<9 && t>.06 && t<.94) hits.push({a,b,d});
      if ((d < bd || (mk.xray && d === bd && z < depth)) && t > 0.06 && t < 0.94) {
        const on3 = line[k].clone().lerp(line[k + 1], u);
        if (!(mk.xray && m.id === mk.sel) && fold.meshOn && !inView(on3)) continue;
        if (m.id === mk.sel && (m.grouped || mk.selMode === 'v') && !mk.xray && mk.views.get(m.id)?.userData.cageVisible?.(on3) === false) continue;
        best = { a, b, t, p: m.v[a].clone().lerp(m.v[b], t), border };
        if (hits) best.distance=d;
        bd = d; depth = z;
      }
    }
  }
  return best;
}

// X-ray: target a specific face by its visible dot. Away from the dots
// keep ordinary nearest-face picking. Exact overlaps prefer the nearer dot.
function faceDot(e, centers) {
  let best = -1, distance = 8, depth = Infinity;
  centers?.forEach((point,i) => {
    const [x,y,z] = screenOf(point);
    if (z < -1 || z > 1) return;
    const d = Math.hypot(x-e.clientX,y-e.clientY);
    if (d < distance || (d === distance && z < depth)) {
      best = i; distance = d; depth = z;
    }
  });
  return best;
}

function rawFace(e, m) {
  if (!m) return -1;
  const P = mk.views.get(m.id)?.userData.vpos;
  if (!P || P.length !== m.v.length) return -1;
  const through = mk.xray && m.id === mk.sel && mk.selMode === 'f';
  if (through) {
    const dot = faceDot(e, mk.views.get(m.id).userData.faceCenters);
    if (dot >= 0) return dot;
  }
  const cull = m.grouped && !through && !mk.views.get(m.id).userData.openSheet;
  const S = P.map(screenOf);
  let best = -1; let bd = Infinity;
  m.faces.forEach((f, fi) => {
    if (m.isolation && !m.isolation.f.has(fi)) return;
    for (const [a, b, c] of faceTriangles(m, f)) {
      if (S[a][2] > 1 || S[b][2] > 1 || S[c][2] > 1) continue;
      const w = bary(e.clientX, e.clientY, S[a], S[b], S[c], cull);
      if (!w) continue;
      const d = camera.position.distanceTo(P[a].clone().multiplyScalar(w[0]).addScaledVector(P[b], w[1]).addScaledVector(P[c], w[2]));
      if (d < bd) { bd = d; best = fi; }
    }
  });
  // Modeling still uses the hidden reference for projection. It cannot occlude the visible polygon cage.
  if (best < 0 || through || (m.grouped && !fold.meshOn)) return best;
  const hit = surfaceHit(e);
  const dh = camera.position.distanceTo(hit?.p || camera.position);
  return hit && bd > dh + dh * 0.03 * fovScale() + 0.005 ? -1 : best;
}
function bary(x, y, a, b, c, frontOnly) {
  const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  // Screen Y grows down, so front-facing polygon triangles have negative winding.
  if (Math.abs(d) < 1e-9 || (frontOnly && d > 0)) return null;
  const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
  const v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
  const w = 1 - u - v;
  return u >= 0 && v >= 0 && w >= 0 ? [u, v, w] : null;
}

// A click on the displayed modifier alone cannot deselect the base.
// Check coverage only on a base miss. No result ID enters selection.
export function overPreview(e, m) {
  const data=m && mk.views.get(m.id)?.userData;
  const preview=data?.preview;
  if (!preview || data.evaluated) return false;
  const p=preview.v.map(screenOf);
  return preview.faces.some(f=>faceTriangles(preview,f).some(([a,b,c])=>
    p[a][2]<=1 && p[b][2]<=1 && p[c][2]<=1 && bary(e.clientX,e.clientY,p[a],p[b],p[c],false)));
}

// Only an evaluated hit may be translated into an editing index. A generated
// element has a visible hit and no base ID; callers must keep that distinction.
export function previewHit(e, base, mode) {
  const mesh = mk.views.get(base.id)?.userData.evaluated;
  if (!mesh) return null;
  const edge = mode === 'e' ? rawEdge(e,mesh) : null;
  const id = mode === 'v' ? rawVertex(e,mesh) : mode === 'f' ? rawFace(e,mesh) : edge && ekey(edge.a,edge.b);
  if (id == null || id === -1) return null;
  return {mesh,id,baseId:baseElement(mesh,mode,id),edge};
}
export function pickVertex(e,m,skip=-1,radius=14) {
  if (!previewInput(m)) return rawVertex(e,m,skip,radius);
  const mesh = mk.views.get(m.id)?.userData.evaluated;
  return mesh?.baseVertex.get(rawVertex(e,mesh,mesh.vmap[skip],radius)) ?? -1;
}
export function pickEdge(e,m) {
  if (!previewInput(m)) return rawEdge(e,m);
  const hit = previewHit(e,m,'e');
  if (hit?.baseId == null) return null;
  const {a,b} = hit.edge;
  return {...hit.edge,a:hit.mesh.baseVertex.get(a),b:hit.mesh.baseVertex.get(b)};
}
export function pickFace(e,m) {
  return previewInput(m) ? previewHit(e,m,'f')?.baseId ?? -1 : rawFace(e,m);
}
