// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- "Vierecke bilden", like Maya's Quadrangulate: n-gons become quads (one triangle where the count is odd) and
// triangle pairs become quads. With points marked it works on the marked faces plus the non-quads that share a marked
// edge (what a limited loop cut leaves next to it), else on the whole mask. Unlike "Netz aufräumen" it never runs a
// cut on through the mesh. "Knick": how far two triangles may be folded and still become one quad.
import { $ } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { pushHistory, restore, snapshot } from './edit.js';
import { fillFace } from './ngonfill.js';
import { trisToQuads } from './quads.js';
import { saveMask } from './save.js';
import { maskById } from './state.js';
import { MID_TOL, mirrorX, onMiddle } from './surface.js';
import { mk } from '../scene.js';

export function regionTest(m, pts) {  // marked faces and the non-quads on a marked edge (mirror sides too)
  const marked = (f) => f.every((i) => pts.has(i));
  const touches = (f) => f.length !== 4 && f.some((x, k) => pts.has(x) && pts.has(f[(k + 1) % f.length]));
  const one = (f) => marked(f) || touches(f);
  return (f) => one(f) || (m.mirror && one(f.map((i) => m.mir[i])));
}

export function pairMirror(m, added) {  // new inner points get their partner on the other side (or sit on the middle)
  const free = new Set(added);
  // how far a partner may lie from the exact mirror spot: both sides are laid onto the form, and a model that is
  // not perfectly symmetric moves them apart by more than a fixed 2 mm (they then stayed without partner)
  let len = 0; let cnt = 0;
  for (const f of m.faces) for (let k = 0; k < f.length; k++) { len += m.v[f[k]].distanceTo(m.v[f[(k + 1) % f.length]]); cnt++; }
  const tol = Math.max(2e-3, 0.3 * (cnt ? len / cnt : 0));
  for (const i of added) {
    if (!free.has(i)) continue;
    free.delete(i);
    if (Math.abs(m.v[i].x) < MID_TOL) { m.v[i].copy(onMiddle(m.v[i])); continue; }
    const want = mirrorX(m.v[i]);
    let best = null; let bd = tol;
    for (const j of free) { const d = m.v[j].distanceTo(want); if (d < bd) { bd = d; best = j; } }
    if (best == null) continue;
    free.delete(best);
    m.mir[i] = best; m.mir[best] = i;
    m.v[best].copy(want);  // both already lie on the form (laid on along the normal): no closest-point jump
  }
}

export function fillNgons(m, inside) {  // every n-gon the test accepts filled; returns { filled, added }
  const added = [];
  const stuck = new Set();
  let filled = 0;
  for (let guard = 0; guard < 2000; guard++) {
    const fi = m.faces.findIndex((f) => f.length > 4 && !stuck.has(f.join()) && inside(f));
    if (fi < 0) break;
    const key = m.faces[fi].join();
    if (fillFace(m, fi, added)) filled++; else stuck.add(key);
  }
  if (mk.selPts?.size) added.forEach((i) => mk.selPts.add(i));  // the marked area stays marked, new points included
  if (m.mirror) pairMirror(m, added);
  return { filled, added };
}

export function quadrangulate(m, warp) {
  const limited = !!mk.selPts?.size;
  const inside = limited ? regionTest(m, mk.selPts) : () => true;
  const { filled, added } = fillNgons(m, inside);
  const tris = trisToQuads(m, { inside, warp });
  return { filled, tris, added: added.length, limited };
}

export function runQuadrangulate() {
  const m = maskById(mk.sel);
  if (!m) return;
  const before = snapshot(m);
  const count = () => [m.faces.filter((f) => f.length > 4).length, m.faces.filter((f) => f.length === 3).length];
  const [ng0, tr0] = count();
  const raw = parseFloat($('quadWarp').value);
  const warp = Number.isFinite(raw) ? Math.max(0, Math.min(90, raw)) : 30;
  let out;
  try { out = quadrangulate(m, warp); } catch (err) {
    restore(m, before);
    maskStatus('Vierecke bilden fehlgeschlagen: ' + err.message, true);
    return;
  }
  const [ng1, tr1] = count();
  if (!out.filled && !out.tris) {
    maskStatus(`Vierecke bilden: nichts zu tun${out.limited ? ' (nur markierte)' : ''}.`);
    return;
  }
  pushHistory(m, before);
  mk.dirty.add(m.id);
  saveMask(m);
  renderFolders();
  updateMaskBar();
  maskStatus(`Vierecke gebildet${out.limited ? ' (nur markierte)' : ''}: N-Ecke ${ng0} → ${ng1}, Dreiecke ${tr0} → ${tr1}`
    + (ng1 + tr1 ? ' (gelbe Punkte zeigen, wo)' : '') + '. Strg+Z nimmt es zurück.');
}
$('quadRun').addEventListener('click', runQuadrangulate);
