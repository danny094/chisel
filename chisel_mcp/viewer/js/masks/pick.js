// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { baseElement, previewOn } from './modview.js';
import { faceTriangles } from './draw.js';
import { inView } from './snap.js';
import { surfaceHit } from './surface.js';
import { ekey } from './state.js';
import { camera, fovScale, key, mk, renderer } from '../scene.js';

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
  const vpos = view?.userData.vpos?.length === m.v.length ? view.userData.vpos : m.v;
  const vis = view?.userData.vis?.length === m.v.length ? view.userData.vis : null;
  let best = -1; let bd = radius;
  vpos.forEach((p, i) => {
    if (i === skip || (vis && !vis[i])) return;
    const [x, y, z] = screenOf(p);
    if (z > 1) return;
    const d = Math.hypot(x - e.clientX, y - e.clientY);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}
export function edgesOf(m) {
  const map = new Map();
  m.faces.forEach((f, fi) => {
    for (let k = 0; k < f.length; k++) {
      const key = ekey(f[k], f[(k + 1) % f.length]);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(fi);
    }
  });
  return map;
}
function rawEdge(e, m) {
  if (!m) return null;
  const epoly = mk.views.get(m.id)?.userData.epoly;
  if (!epoly) return null;
  let best = null; let bd = 9;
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
      if (d < bd && t > 0.06 && t < 0.94) {
        const on3 = line[k].clone().lerp(line[k + 1], u);
        if (!inView(on3)) continue;
        best = { a, b, t, p: m.v[a].clone().lerp(m.v[b], t), border };
        bd = d;
      }
    }
  }
  return best;
}

// the face of mask m under the cursor (Flaeche mode), the one nearest the camera and not behind the model
function rawFace(e, m) {
  if (!m) return -1;
  const P = mk.views.get(m.id)?.userData.vpos;
  if (!P || P.length !== m.v.length) return -1;
  const S = P.map(screenOf);
  let best = -1; let bd = Infinity;
  m.faces.forEach((f, fi) => {
    for (const [a, b, c] of faceTriangles(m, f)) {
      if (S[a][2] > 1 || S[b][2] > 1 || S[c][2] > 1) continue;
      const w = bary(e.clientX, e.clientY, S[a], S[b], S[c]);
      if (!w) continue;
      const d = camera.position.distanceTo(P[a].clone().multiplyScalar(w[0]).addScaledVector(P[b], w[1]).addScaledVector(P[c], w[2]));
      if (d < bd) { bd = d; best = fi; }
    }
  });
  if (best < 0) return -1;
  const hit = surfaceHit(e);
  const dh = camera.position.distanceTo(hit?.p || camera.position);
  return hit && bd > dh + dh * 0.03 * fovScale() + 0.005 ? -1 : best;
}
function bary(x, y, a, b, c) {
  const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(d) < 1e-9) return null;
  const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
  const v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
  const w = 1 - u - v;
  return u >= 0 && v >= 0 && w >= 0 ? [u, v, w] : null;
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
  if (!previewOn(m)) return rawVertex(e,m,skip,radius);
  const mesh = mk.views.get(m.id)?.userData.evaluated;
  return mesh?.baseVertex.get(rawVertex(e,mesh,mesh.vmap[skip],radius)) ?? -1;
}
export function pickEdge(e,m) {
  if (!previewOn(m)) return rawEdge(e,m);
  const hit = previewHit(e,m,'e');
  if (hit?.baseId == null) return null;
  const {a,b} = hit.edge;
  return {...hit.edge,a:hit.mesh.baseVertex.get(a),b:hit.mesh.baseVertex.get(b)};
}
export function pickFace(e,m) {
  return previewOn(m) ? previewHit(e,m,'f')?.baseId ?? -1 : rawFace(e,m);
}
