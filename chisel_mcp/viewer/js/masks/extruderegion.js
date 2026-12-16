// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- E on a selection, like Blender's "Extrude Region": several border edges, points and whole faces at once.
// Chosen faces form a region: its corners on the region's rim get copies, the faces take the copies (the old faces
// are gone, as in Blender), and every rim edge gets a wall between old and new corner. Chosen border edges outside
// the region each grow a quad; edges of one chain share their new corners. A mirrored mask extrudes its mirror
// image too; a corner on the middle line gets one copy on the middle line.
import { copyGroup, groupFaces } from './facegroups.js';
import { edgesOf } from './pick.js';
import { selectionFor } from './selection.js';
import { endpoints } from './selectpath.js';
import { ekey } from './state.js';
import { mk } from '../scene.js';

const faceKey = (f) => [...f].sort((a, b) => a - b).join(',');

/** what E extrudes for the current selection: { faces: [face index], edges: [[a, b] border edge] } */
export function extrudeInput(m) {
  const edges = edgesOf(m);
  const explicit = selectionFor(m);
  const sel = explicit?.selected.size ? explicit.selected : null;
  const pts = mk.selPts;
  let edgeOn;
  if (mk.selMode === 'e' && sel) {
    const chosen = new Set(sel);
    edgeOn = (k) => chosen.has(k);
  } else edgeOn = (k) => { const [a, b] = k.split(',').map(Number); return pts.has(a) && pts.has(b); };
  const faces = [];
  m.faces.forEach((f, fi) => {
    const on = mk.selMode === 'f' && sel ? sel.has(fi) : f.every((a, k) => edgeOn(ekey(a, f[(k + 1) % f.length])));
    if (on) faces.push(fi);
  });
  const inRegion = new Set(faces.flatMap((fi) => m.faces[fi].map((a, k, f) => ekey(a, f[(k + 1) % f.length]))));
  const border = [];
  if (mk.selMode !== 'f' || !sel) {
    for (const [k, fs] of edges) if (fs.length === 1 && !inRegion.has(k) && edgeOn(k)) border.push(k.split(',').map(Number));
  }
  return { faces, edges: border };
}

function orient(m, fi, a, b) {  // [a, b] in the order face fi walks it
  const f = m.faces[fi];
  const k = f.indexOf(a);
  return f[(k + 1) % f.length] === b ? [a, b] : [b, a];
}

/** the mirror images join the input (a mirrored mask stays symmetric) */
export function withMirror(m, faces, edges) {
  if (!m.mirror) return { faces, edges };
  const byKey = new Map(m.faces.map((f, fi) => [faceKey(f), fi]));
  const all = new Set(faces);
  for (const fi of faces) {
    const twin = byKey.get(faceKey(m.faces[fi].map((i) => m.mir[i])));
    if (twin != null) all.add(twin);
  }
  const ek = edgesOf(m);
  const keys = new Map(edges.map(([a, b]) => [ekey(a, b), [a, b]]));
  for (const [a, b] of edges) {
    const k = ekey(m.mir[a], m.mir[b]);
    if ((ek.get(k) || []).length === 1 && !keys.has(k)) keys.set(k, [m.mir[a], m.mir[b]]);
  }
  return { faces: [...all], edges: [...keys.values()] };
}

/**
 * Extrude faces and border edges of m in place. Returns null for empty or pinched rims, else
 * { moved: [indices that move], source: Map(new index -> the point it was copied from), faces, edges } where faces
 * are the region faces (same indices, now on the copies) and edges the new outer edges of extruded border edges.
 */
export function extrudeRegion(m, input, mirror = true) {  // mirror = false: exactly the given faces (inset.js)
  const { faces, edges } = mirror ? withMirror(m, input.faces, input.edges) : input;
  if (!faces.length && !edges.length) return null;
  const ek = edgesOf(m);
  const region = new Set(faces);
  // the rim of the region: edges with exactly one region face, walked as that face walks them
  const rim = [];
  for (const [k, fs] of ek) {
    const inside = fs.filter((fi) => region.has(fi));
    if (inside.length !== 1) continue;
    const [a, b] = endpoints(k);
    rim.push(orient(m, inside[0], a, b));
  }
  // Each rim edge creates one wall at each end. A third wall on the same
  // vertical would pinch the extrusion. Check the expanded selection before dup().
  const walls = new Map();
  for (const chain of [rim, edges]) for (const edge of chain) for (const i of edge) {
    const count = (walls.get(i) || 0) + 1;
    if (count > 2) return null;
    walls.set(i, count);
  }
  const copy = new Map();
  const source = new Map();
  const dup = (i) => {
    if (copy.has(i)) return copy.get(i);
    const k = m.v.length;
    m.v.push(m.v[i].clone());
    m.mir.push(k);
    copy.set(i, k);
    source.set(k, i);
    return k;
  };
  for (const [a, b] of rim) { dup(a); dup(b); }
  const lone = edges.map(([a, b]) => orient(m, ek.get(ekey(a, b))[0], a, b));
  for (const [a, b] of lone) { dup(a); dup(b); }
  if (m.mirror) for (const [i, k] of copy) m.mir[k] = copy.get(m.mir[i]) ?? k;  // a middle corner: its own partner
  // the region faces move onto the copies (interior corners are not copied: they simply move with them)
  const originalCount = m.faces.length;
  for (const fi of faces) m.faces[fi] = copyGroup(m.faces[fi],m.faces[fi].map((i) => copy.get(i) ?? i));
  for (const [a, b] of rim) m.faces.push([a, b, copy.get(b), copy.get(a)]);  // the region face walked a -> b
  for (const [a, b] of lone) m.faces.push([b, a, copy.get(a), copy.get(b)]);  // its own face still walks a -> b
  groupFaces(m,originalCount);
  const moved = new Set(copy.values());
  for (const fi of faces) for (const i of m.faces[fi]) moved.add(i);
  return { moved: [...moved], source, faces, originalCount, edges: lone.map(([a, b]) => ekey(copy.get(a), copy.get(b))) };
}
