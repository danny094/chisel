// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- "Nähte angleichen": the chosen mask and every shown mask next to it meet along their borders with the SAME
// points, like two meshes welded at a seam. Border points of the chosen mask that lie close to a neighbour's border
// (up to 40 % of an edge) go onto the neighbour's nearest border point; if that one is taken, onto the neighbour's
// border edge, and the neighbour gets a point there. Neighbour points left on the chosen mask's border edges are put
// into those edges too. Then the faces along the seam are made quads again (n-gons filled, triangle pairs joined),
// as "Vierecke bilden" does. Gaps of a few millimetres and the n-gons that welding by hand left are gone.
// Both sides of a mirrored mask are handled alike (each side meets its own neighbours); new points get their
// mirror partners afterwards.
import { $ } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { addOnEdge, pushHistory, restore, snapshot } from './edit.js';
import { edgesOf } from './pick.js';
import { fillNgons, pairMirror } from './quadrangulate.js';
import { trisToQuads } from './quads.js';
import { removeLoneTriangles, removeTrianglePairs } from './tripairs.js';
import { saveMask } from './save.js';
import { maskVisible } from './snap.js';
import { maskById } from './state.js';
import { mk } from '../scene.js';

const SAME = 1e-6;  // metres: two points this close are one point

function borderEdges(m) {
  const out = [];
  for (const [key, faces] of edgesOf(m)) if (faces.length === 1) out.push(key.split(',').map(Number));
  return out;
}
function onSegment(p, a, b) {  // { d, t, q }: distance of p from segment a-b, where along it, the spot
  const ab = b.clone().sub(a);
  const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / (ab.lengthSq() || 1)));
  const q = a.clone().addScaledVector(ab, t);
  return { d: q.distanceTo(p), t, q };
}
function medianBorderEdge(m) {
  const L = borderEdges(m).map(([a, b]) => m.v[a].distanceTo(m.v[b])).sort((x, y) => x - y);
  return L.length ? L[L.length >> 1] : 0;
}
function nearestEdge(m, p, tol) {  // the border edge of m that p lies next to (not at its ends), or null
  let best = null;
  for (const [a, b] of borderEdges(m)) {
    const s = onSegment(p, m.v[a], m.v[b]);
    if (s.d < tol && s.t > 0.02 && s.t < 0.98 && (!best || s.d < best.d)) best = { ...s, a, b };
  }
  return best;
}

/** weld the borders of m and o; returns how many points moved / were added on each side */
function weldPair(m, o, tol, added) {
  let moved = 0; let intoO = 0; let intoM = 0;
  const bm = [...new Set(borderEdges(m).flat())];
  const bo = new Set(borderEdges(o).flat());
  const taken = new Set();
  // 1. the chosen mask's border points onto the neighbour's points (nearest pairs first, each point used once)
  const pairs = [];
  for (const i of bm) for (const j of bo) {
    const d = m.v[i].distanceTo(o.v[j]);
    if (d < tol) pairs.push([d, i, j]);
  }
  pairs.sort((x, y) => x[0] - y[0]);
  const done = new Set();
  for (const [d, i, j] of pairs) {
    if (done.has(i) || taken.has(j)) continue;
    done.add(i); taken.add(j);
    if (d > SAME) { m.v[i].copy(o.v[j]); moved++; }
  }
  // 2. the rest of them onto the neighbour's border edges; the neighbour gets a point there
  for (const i of bm) {
    if (done.has(i)) continue;
    const e = nearestEdge(o, m.v[i], tol);
    if (!e) continue;
    const k = addOnEdge(o, e.a, e.b, e.q.clone());
    added.get(o).push(k);
    m.v[i].copy(o.v[k]); done.add(i); moved++; intoO++;
  }
  // 3. neighbour points that sit on the chosen mask's border edges (and on none of its points) go into those edges
  for (const j of borderEdges(o).flat()) {
    if (m.v.some((p) => p.distanceTo(o.v[j]) < SAME)) continue;
    const e = nearestEdge(m, o.v[j], tol);
    if (!e) continue;
    const k = addOnEdge(m, e.a, e.b, o.v[j].clone());
    added.get(m).push(k); intoM++;
  }
  return { moved, intoO, intoM };
}

function tidy(m, added, others = []) {  // quads again along the seam: only faces that touch a changed point
  const touched = new Set(added);
  const near = (f) => f.some((i) => touched.has(i));
  if (m.mirror && added.length) pairMirror(m, added);
  const { filled } = fillNgons(m, (f) => f.length > 4);
  const tris = trisToQuads(m, { inside: (f) => f.length === 3 || near(f), warp: 30 });
  // the triangles left where one side of a seam had a point more: in pairs through the quads into quads
  const paired = removeTrianglePairs(m);
  // a triangle left alone goes to a border that touches no other mask and becomes a quad there
  const shared = new Set(others.flatMap((o) => o.v.map((p) => p.toArray().map((c) => c.toFixed(6)).join())));
  const free = (a, b) => ![a, b].some((i) => shared.has(m.v[i].toArray().map((c) => c.toFixed(6)).join()));
  const lone = removeLoneTriangles(m, free);
  if (m.mirror && lone.length) pairMirror(m, lone);
  return filled + tris + paired + lone.length;
}

export function runSeamJoin({ quiet = false, label = null } = {}) {  // quiet: right after "Netz anlegen", no complaint without neighbours
  const m = maskById(mk.sel);
  if (!m) return;
  const others = mk.list.filter((o) => o.id !== m.id && maskVisible(o) && mk.views.get(o.id)?.visible !== false && o.faces.length);
  if (!others.length) { if (!quiet) maskStatus('Nähte angleichen: keine andere sichtbare Maske daneben.', true); return; }
  const tol = Math.max(0.002, 0.4 * medianBorderEdge(m));
  const touched = [m, ...others];
  const before = new Map(touched.map((x) => [x, snapshot(x)]));
  const added = new Map(touched.map((x) => [x, []]));
  const count = (x) => x.faces.filter((f) => f.length !== 4).length;
  const ng0 = new Map(touched.map((x) => [x, count(x)]));
  let moved = 0; let inserted = 0; const names = [];
  try {
    for (const o of others) {
      const r = weldPair(m, o, tol, added);
      if (r.moved || r.intoO || r.intoM) names.push(o.name);
      moved += r.moved; inserted += r.intoO + r.intoM;
    }
    for (const x of touched) if (added.get(x).length || x === m) tidy(x, added.get(x), touched.filter((y) => y !== x));
  } catch (err) {
    for (const [x, s] of before) restore(x, s);
    maskStatus('Nähte angleichen fehlgeschlagen: ' + err.message, true);
    return;
  }
  const changed = touched.filter((x) => JSON.stringify(x.faces) !== JSON.stringify(before.get(x).faces)
    || x.v.some((p, i) => !before.get(x).v[i] || p.distanceTo(before.get(x).v[i]) > SAME));
  if (!changed.length) { if (!quiet) maskStatus(`Nähte angleichen: „${m.name}“ liegt schon sauber an.`); return; }
  for (const x of changed) {
    pushHistory(x, before.get(x));
    mk.dirty.add(x.id);
    saveMask(x);
  }
  renderFolders();
  updateMaskBar();
  const ng = changed.map((x) => `${x.name} ${ng0.get(x)} → ${count(x)}`).join(', ');
  if (label) { maskStatus(`„${label}“ angelegt und an ${names.join(', ')} angeschlossen: ${moved} Punkte angelegt, ${inserted} eingefügt. Nicht-Vierecke: ${ng}.`); return; }
  maskStatus(`Nähte angeglichen mit ${names.join(', ') || 'den Nachbarn'}: ${moved} Punkte angelegt, ${inserted} Punkte eingefügt. Nicht-Vierecke: ${ng}. Strg+Z nimmt es je Maske zurück.`);
}

$('seamRun')?.addEventListener('click', runSeamJoin);
