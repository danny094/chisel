// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- mesh checks for the "Prüfen" panel, like Maya's Cleanup: each check finds faces, edges or points of one kind.
// With points marked only the marked area (and the n-gons on its edge) counts. Repairs live in checkfix.js, the
// panel in checkpanel.js, the marks in the net in checkview.js.
import { edgesOf } from './pick.js';
import { regionTest } from './quadrangulate.js';
import { isSliver, polesOf, polyNormal, reflexCorners } from './quads.js';
import { mk } from '../scene.js';

const dist = (m, a, b) => m.v[a].distanceTo(m.v[b]);
const faceIdx = (m, ok, test) => m.faces.map((f, fi) => fi).filter((fi) => (!ok || ok(m.faces[fi])) && test(m.faces[fi]));
function edgesWhere(m, ok, test) {
  const out = [];
  for (const [key, fs] of edgesOf(m)) {
    if (ok && !fs.some((fi) => ok(m.faces[fi]))) continue;
    const [a, b] = key.split(',').map(Number);
    if (test(a, b, fs)) out.push([a, b]);
  }
  return out;
}

// an edge far shorter than the other edges of its own faces: a slip or a double click (a dense area is wanted)
export function tinyEdges(m, ok) {
  return edgesWhere(m, ok, (a, b, fs) => {
    let sum = 0; let n = 0;
    for (const fi of fs) {
      const f = m.faces[fi];
      f.forEach((x, k) => { const y = f[(k + 1) % f.length]; if ((x === a && y === b) || (x === b && y === a)) return; sum += dist(m, x, y); n++; });
    }
    return n > 0 && dist(m, a, b) < (sum / n) * 0.03;
  });
}
// a face squashed flat (tiny area for its own outline: a dense area is fine) or a second face over the same points
export function flatFaces(m, ok) {
  const seen = new Set();
  return faceIdx(m, ok, (f) => {
    const key = [...f].sort((x, y) => x - y).join();
    const twin = seen.has(key);
    seen.add(key);
    let per = 0;
    f.forEach((x, k) => { per += dist(m, x, f[(k + 1) % f.length]); });
    return twin || polyNormal(m, f).length() / 2 < 0.0005 * per * per;  // a square has 1/16, a 1:500 strip about this
  });
}

export const CHECKS = [
  { id: 'ngon', label: 'N-Ecke', tip: 'Flächen mit mehr als 4 Ecken', fix: true,
    find: (m, ok) => ({ faces: faceIdx(m, ok, (f) => f.length > 4) }) },
  { id: 'tri', label: 'Dreiecke', tip: 'Zwei passende Dreiecke werden ein Viereck', fix: true,
    find: (m, ok) => ({ faces: faceIdx(m, ok, (f) => f.length === 3) }) },
  { id: 'concave', label: 'Eingedellte Flächen', tip: 'Eine Ecke zeigt nach innen', fix: true,
    find: (m, ok) => ({ faces: faceIdx(m, ok, (f) => f.length >= 4 && reflexCorners(m, f).length > 0) }) },
  { id: 'flat', label: 'Flächen ohne Fläche', tip: 'Plattgedrückt oder doppelt über denselben Punkten', fix: true,
    find: (m, ok) => ({ faces: flatFaces(m, ok) }) },
  { id: 'tiny', label: 'Winzige Kanten', tip: 'Viel kürzer als die Kanten daneben: doppelte Punkte', fix: true,
    find: (m, ok) => ({ edges: tinyEdges(m, ok) }) },
  { id: 'sliver', label: 'Sehr schmale Vierecke', tip: 'Eine Ecke fast gerade', fix: false,
    find: (m, ok) => ({ faces: faceIdx(m, ok, (f) => isSliver(m, f)) }) },
  { id: 'pole', label: 'Pole', tip: 'Innere Punkte ohne 4 Kanten: oft gewollt (Nasenflügel)', fix: false,
    find: (m) => ({ points: polesOf(m).filter((i) => !mk.selPts?.size || mk.selPts.has(i)) }) },
  { id: 'crowd', label: 'Kanten mit 3+ Flächen', tip: 'Das Netz ist dort keine Fläche mehr', fix: false,
    find: (m, ok) => ({ edges: edgesWhere(m, ok, (a, b, fs) => fs.length > 2) }) },
];

export const scope = (m) => (mk.selPts?.size ? regionTest(m, mk.selPts) : null);
export const runCheck = (c, m) => c.find(m, scope(m));
export const hits = (r) => (r.faces?.length || 0) + (r.edges?.length || 0) + (r.points?.length || 0);
