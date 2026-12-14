// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- repairs for the "Prüfen" panel, one per fixable check, run in a fixed order (flat faces and tiny edges first:
// they change the points the other repairs work on). Merges keep their indices until the end (one compact after),
// and the marked points are carried over the renumbering.
import { compactKeep, mergeVertex } from './edit.js';
import { copyGroup } from './facegroups.js';
import { sharedPoints } from './cleanup.js';
import { flatFaces, scope, tinyEdges } from './checks.js';
import { fillNgons } from './quadrangulate.js';
import { reflexCorners, trisToQuads } from './quads.js';
import { ekey } from './state.js';
import { mk } from '../scene.js';

function mergeEdge(m, a, b, shared) {  // a point shared with another mask stays where it is
  if (shared.has(a) && shared.has(b)) return false;
  if (shared.has(a)) mergeVertex(m, b, a, false); else mergeVertex(m, a, b, false);
  return true;
}

function fixFlat(m) {
  const shared = sharedPoints(m);
  let n = 0;
  const skip = new Set();
  for (let guard = 0; guard < 500; guard++) {
    const fi = flatFaces(m, scope(m)).find((i) => !skip.has(m.faces[i].join()));
    if (fi == null) break;
    const f = m.faces[fi];
    const key = [...f].sort((x, y) => x - y).join();
    if (m.faces.some((g, gi) => gi !== fi && [...g].sort((x, y) => x - y).join() === key)) { m.faces.splice(fi, 1); n++; continue; }
    let best = null;  // squashed: its shortest edge collapses
    f.forEach((x, k) => { const y = f[(k + 1) % f.length]; const d = m.v[x].distanceTo(m.v[y]); if (!best || d < best.d) best = { d, x, y }; });
    if (mergeEdge(m, best.x, best.y, shared)) n++; else skip.add(f.join());
  }
  return n;
}

function fixTiny(m) {
  const shared = sharedPoints(m);
  const skip = new Set();
  let n = 0;
  for (let guard = 0; guard < 500; guard++) {
    const e = tinyEdges(m, scope(m)).find(([a, b]) => !skip.has(ekey(a, b)));
    if (!e) break;
    if (mergeEdge(m, e[0], e[1], shared)) n++; else skip.add(ekey(e[0], e[1]));
  }
  return n;
}

function splitAt(m, fi, k) {  // quad fi into two triangles along the diagonal from its corner k (this face only)
  const f = m.faces[fi];
  m.faces.splice(fi, 1, copyGroup(f, [f[k], f[(k + 1) % 4], f[(k + 2) % 4]]), copyGroup(f, [f[(k + 2) % 4], f[(k + 3) % 4], f[k]]));
}
function fixConcave(m) {  // a dented quad splits from its inner corner into two triangles (n-gons: see fixNgon)
  const ok = scope(m);
  let n = 0;
  for (let guard = 0; guard < 500; guard++) {
    const fi = m.faces.findIndex((g) => g.length === 4 && (!ok || ok(g)) && reflexCorners(m, g).length);
    if (fi < 0) break;
    const f = m.faces[fi];
    const k = reflexCorners(m, f)[0];
    const twin = m.mirror ? f.map((i) => m.mir[i]) : null;
    splitAt(m, fi, k);
    n++;
    if (!twin || twin.every((x, j) => x === f[j])) continue;
    const key = [...twin].sort((x, y) => x - y).join();  // the mirror face, split at the mirror corner
    const ti = m.faces.findIndex((g) => g.length === 4 && [...g].sort((x, y) => x - y).join() === key);
    if (ti >= 0) { splitAt(m, ti, m.faces[ti].indexOf(twin[k])); n++; }
  }
  return n;
}

const FIX = {
  flat: fixFlat,
  tiny: fixTiny,
  ngon: (m) => fillNgons(m, scope(m) || (() => true)).filled,
  concave: fixConcave,
  tri: (m, warp) => trisToQuads(m, { inside: scope(m) || undefined, warp }),
};
const ORDER = ['flat', 'tiny', 'ngon', 'concave', 'tri'];

export function repair(m, ids, warp) {  // returns { id: count } for the repairs that did something
  const out = {};
  let merged = false;
  for (const id of ORDER) {
    if (!ids.has(id)) continue;
    const n = FIX[id](m, warp);
    if (n) out[id] = n;
    if (n && (id === 'flat' || id === 'tiny')) merged = true;
  }
  if (merged) compactKeep(m, mk.selPts);
  return out;
}
