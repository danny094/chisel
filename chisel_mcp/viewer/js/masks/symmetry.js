// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- symmetry: with "Spiegeln" every point off the middle has a partner on the other side. When a step cannot
// change the other side too (its net differs there), the two sides drift apart and later mirrored steps find no
// partners any more - mirroring seems to stop. Two helps: a warning right when a step loses partners, and
// "Gegenseite angleichen", which rebuilds the far side as the exact mirror of the side facing the camera.
import { camera, mk } from '../scene.js';
import { MID_TOL, surfSnap, onMiddle, mirrorX } from './surface.js';
import { maskById } from './state.js';
import { pushHistory, snapshot } from './edit.js';
import { copyGroup } from './facegroups.js';
import { saveMask } from './save.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { renderFolders } from '../folders.js';
import { $ } from '../core.js';

const MID = MID_TOL;  // closer to X = 0 than this: a point of the middle line

// points that should have a partner but have none
export function unpaired(m) {
  if (!m.mirror) return 0;
  let n = 0;
  m.v.forEach((p, i) => { if (m.mir[i] === i && Math.abs(p.x) > MID) n++; });
  return n;
}

export function mirrorSides(m, sign) {  // keep the side with x * sign > 0 and the middle, mirror it over
  const keep = (i) => m.v[i].x * sign > MID || Math.abs(m.v[i].x) <= MID;
  const others = mk.list.filter((x) => x.id !== m.id).flatMap((x) => x.v);
  const map = new Map(); const v = []; const mir = [];
  m.v.forEach((p, i) => {
    if (!keep(i)) return;
    map.set(i, v.length);
    v.push(Math.abs(p.x) <= MID ? onMiddle(p) : p.clone());
    mir.push(v.length - 1);
  });
  const twin = new Map();
  for (const [old, k] of map) {
    if (Math.abs(v[k].x) <= MID) { twin.set(old, k); continue; }
    let q = surfSnap(mirrorX(v[k])).p;
    // a point shared with another mask on the far side keeps that exact spot (the common border stays closed)
    const shared = others.find((o) => o.distanceTo(q) < 0.0015);
    if (shared) q = shared.clone();
    v.push(q);
    const t = v.length - 1;
    mir[k] = t; mir.push(k);
    twin.set(old, t);
  }
  // a far point without a partner: the near point at its mirrored place, if one is close (the drifted area)
  let edge = 0; let cnt = 0;
  for (const f of m.faces) for (let k = 0; k < f.length; k++) { edge += m.v[f[k]].distanceTo(m.v[f[(k + 1) % f.length]]); cnt++; }
  const tol = cnt ? (edge / cnt) * 0.6 : 0.005;
  const byPlace = (i) => {
    const want = mirrorX(m.v[i]);
    let best = null; let bd = tol;
    for (const [old] of map) { const d = m.v[old].distanceTo(want); if (d < bd) { bd = d; best = old; } }
    return best == null ? null : twin.get(best);
  };
  const faces = []; let lost = 0; const seenKeys = new Set();
  const fkey = (f) => f.slice().sort((x, y) => x - y).join(',');
  for (const f of m.faces) {
    if (!f.every(keep)) {
      // on the far side (middle points do not count): rebuilt from the near side
      if (!f.some((i) => m.v[i].x * sign > MID)) continue;
      // a face reaching over the middle (nose bridge): its far points become the new mirror points of their partners
      const g = f.map((i) => (keep(i) ? map.get(i) : (m.mir[i] !== i && keep(m.mir[i]) ? twin.get(m.mir[i]) : byPlace(i))));
      if (g.some((x) => x == null) || new Set(g).size !== g.length) { lost++; continue; }
      if (!seenKeys.has(fkey(g))) { seenKeys.add(fkey(g)); faces.push(copyGroup(f, g)); }
      continue;
    }
    faces.push(copyGroup(f, f.map((i) => map.get(i))));
    const mf = copyGroup(f, f.map((i) => twin.get(i)).reverse());
    if (mf.some((x, k) => mf.indexOf(x) !== k)) continue;  // a face lying on the middle: only once
    if (f.some((i) => Math.abs(m.v[i].x) > MID)) faces.push(mf);
  }
  if (m.cutVerts?.size) m.cutVerts = new Set([...m.cutVerts].filter(i => map.has(i)).flatMap(i => [map.get(i), twin.get(i)]));
  m.v = v; m.faces = faces; m.mir = mir;
  return { lost };
}

export function runMirrorSides() {
  const m = maskById(mk.sel);
  if (!m) return;
  const sign = camera.position.x >= 0 ? 1 : -1;  // the side you look at wins (+X = the model's left)
  const before = snapshot(m);
  const u0 = unpaired(m);
  const { lost } = mirrorSides(m, sign);
  pushHistory(m, before);
  m.mirror = true;
  mk.dirty.add(m.id);
  saveMask(m);
  mk.asym.set(m.id, 0);
  renderFolders();
  updateMaskBar();
  maskStatus(`Gegenseite neu als Spiegelbild der ${sign > 0 ? 'linken' : 'rechten'} Modellseite aufgebaut `
    + `(${u0} Punkte ohne Partner vorher).${lost ? ` ${lost} Flächen über der Mitte ließen sich nicht zuordnen und fielen weg.` : ''} Strg+Z nimmt es zurück.`);
}

export function rememberSymmetry(m) { if (m) mk.asym.set(m.id, unpaired(m)); }  // when a mask is selected

// after a saved step: did it lose partners? (called from saveMask)
mk.asym = new Map();
export function checkSymmetry(m) {
  const now = unpaired(m);
  const was = mk.asym.has(m.id) ? mk.asym.get(m.id) : now;
  mk.asym.set(m.id, now);
  if (m.mirror && now > was) {
    maskStatus(`Achtung: Dieser Schritt konnte die Gegenseite nicht mitändern (dort ist das Netz anders). `
      + `${now} Punkte ohne Spiegelpartner. „Gegenseite angleichen“ baut sie neu auf.`, true);
  }
}

$('maskSymmetrize').addEventListener('click', runMirrorSides);
