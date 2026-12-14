// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- bevel, part 2 (Ctrl+B, like Blender's edge bevel): every chosen edge becomes a strip of `n` rows. Around each
// point bevelfan.js makes the copies; here the strips are laid between them: at each end of an edge a chain of
// evenly spaced points runs straight from the copy on one side to the copy on the other, and the rows connect the
// two chains. At the end of a path the rows run together in one point (a fan of triangles, like Blender). Edges on
// the border of the net (one face) are left alone, as in Blender. Mirrored masks bevel the mirrored edges too.
import { bevelPoint } from './bevelfan.js';
import { maskNormals, projectAlong } from './draw.js';
import { atLength, formPath } from './formpath.js';
import { compactKeep } from './edit.js';
import { copyGroup, groupFaces } from './facegroups.js';
import { edgesOf } from './pick.js';
import { pairMirror } from './quadrangulate.js';
import { ekey } from './state.js';

export function selectedEdges(m, pts, explicit = null) {
  const out = new Set();
  const edges = edgesOf(m);
  for (const key of edges.keys()) {
    const [a, b] = key.split(',').map(Number);
    if (explicit ? !explicit.has(key) : !pts.has(a) || !pts.has(b)) continue;
    out.add(key);
    if (m.mirror && edges.has(ekey(m.mir[a], m.mir[b]))) out.add(ekey(m.mir[a], m.mir[b]));
  }
  return out;
}

// Where two strips meet at a corner (the chosen edges bend at a point) the outer corner stays open between them:
// every hole that runs through a point which was inside the net before gets one face (Blender's corner patch).
function closeCorners(m, inner) {
  const dir = new Set();
  for (const f of m.faces) f.forEach((a, k) => dir.add(`${a}>${f[(k + 1) % f.length]}`));
  const next = new Map();  // along the open edges, the way a face closing them has to run
  for (const e of dir) { const [a, b] = e.split('>').map(Number); if (!dir.has(`${b}>${a}`)) next.set(b, a); }
  const seen = new Set();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop = [];
    let x = s;
    while (x != null && !seen.has(x) && loop.length < 200) { seen.add(x); loop.push(x); x = next.get(x); }
    if (x === s && loop.length >= 3 && loop.some((i) => inner.has(i))) m.faces.push(loop);
  }
}

/** Bevels the edges in `sel` (ekeys) with width w (m) and n rows. Returns { made, strip, w } or { error }. */
export function applyBevel(m, sel, w, n) {
  const edges = edgesOf(m);
  const picked = [...sel].filter((k) => edges.has(k));
  if (!picked.length) return { error: 'none' };
  const keys = picked.filter((k) => edges.get(k).length === 2);  // a border edge has nothing to bevel against
  if (!keys.length) return { error: 'border' };
  const isSel = (a, b) => sel.has(ekey(a, b)) && edges.get(ekey(a, b))?.length === 2;
  const ends = keys.flatMap((k) => k.split(',').map(Number));
  const pts = new Set(ends);
  const border = new Set();  // points on the open border of the net before the bevel
  for (const [k, fs] of edges) if (fs.length === 1) k.split(',').forEach((x) => border.add(Number(x)));
  const inner = new Set([...pts].filter((v) => !border.has(v)));
  for (const v of pts) if (ends.filter((x) => x === v).length > 2) return { error: 'junction' };
  for (const [k, fs] of edges) {  // an edge with 3+ faces at a bevelled point: the net is no surface there
    if (fs.length > 2 && k.split(',').some((x) => pts.has(Number(x)))) return { error: 'fan' };
  }
  const facesAt = new Map();
  m.faces.forEach((f, fi) => f.forEach((v) => { if (pts.has(v)) (facesAt.get(v) || facesAt.set(v, []).get(v)).push(fi); }));
  // new points go onto the form along the net's own normal, like cut points (knife.js edgePoint): "closest point"
  // jumped to the far side of thin parts (a roof) and to bumps the drawn net floats over
  const { vn, reach } = maskNormals(m);
  const proj = (p, nn) => (m.space ? p.clone() : projectAlong(p, nn, reach, 0));
  const lim = { w: Infinity };  // a dry run first: the width every copy allows, then all copies alike
  for (const v of pts) if (!bevelPoint(m, v, facesAt.get(v) || [], isSel, w, () => -1, vn, lim, proj)) return { error: 'fan' };
  w = Math.min(w, lim.w);
  const added = [];
  const add = (p, nn) => {
    const id = m.v.length;
    m.v.push(proj(p, nn)); m.mir.push(id); vn[id] = nn.clone().normalize();
    added.push(id);
    return id;
  };
  const per = new Map();
  for (const v of pts) per.set(v, bevelPoint(m, v, facesAt.get(v) || [], isSel, w, add, vn, { w: Infinity }, proj));
  const chains = new Map();
  const chain = (x, F, G) => {  // the evenly spaced points at end x from F's side to G's side; end = the fan's tip
    const r = per.get(x);
    const sF = r.side.get(F); const sG = r.side.get(G);
    if (!sF || !sG || sF.p === sG.p) return null;
    const a = sF.p; const b = sG.p;
    const end = sF.sector === sG.sector ? sF.end : null;
    const key = `${x}|${Math.min(a, b)}|${Math.max(a, b)}`;
    if (!chains.has(key)) {
      const L = [a];
      const path = formPath(m.v[a], m.v[b], vn[a], vn[b], proj);  // evenly by length on the form, not through the air
      for (let j = 1; j < n; j++) L.push(add(...atLength(path, path.total * j / n)));
      L.push(b);
      chains.set(key, { L, a });
    }
    const c = chains.get(key);
    return { L: c.a === a ? c.L : [...c.L].reverse(), end };
  };
  const strips = [];
  for (const key of keys) {
    let [u, v] = key.split(',').map(Number);
    const fs = edges.get(key);
    const walks = (fi, a, b) => { const f = m.faces[fi]; return f[(f.indexOf(a) + 1) % f.length] === b; };
    let F = fs.find((fi) => walks(fi, u, v));
    if (F == null) { [u, v] = [v, u]; F = fs.find((fi) => walks(fi, u, v)); }
    if (F == null) continue;
    const G = fs.find((fi) => fi !== F);
    const cu = chain(u, F, G); const cv = chain(v, F, G);
    if (!cu || !cv) continue;
    for (let k = 0; k < n; k++) {
      strips.push([cv.L[k], cu.L[k], cu.L[k + 1], cv.L[k + 1]]);
      if (cu.end != null) strips.push([cu.L[k + 1], cu.L[k], cu.end]);  // the rows run together at the path's end
      if (cv.end != null) strips.push([cv.L[k], cv.L[k + 1], cv.end]);
    }
  }
  m.faces = m.faces.map((f, fi) => copyGroup(f, f.flatMap((x) => {
    const o = per.get(x)?.ops.get(fi);
    if (!o) return [x];
    return [...(o.before != null ? [o.before] : []), o.replace ?? x, ...(o.after != null ? [o.after] : [])];
  })));
  const first = m.faces.length;
  m.faces.push(...strips);
  closeCorners(m, inner);
  groupFaces(m, first);  // the new rows and corners: one new group, like the bevel modifier
  if (m.mirror) pairMirror(m, added);
  const strip = new Set(strips.flat());
  compactKeep(m, strip);
  return { made: strips.length, strip, w };
}
