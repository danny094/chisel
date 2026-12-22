// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $ } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { compact, pushHistory, restore, snapshot } from './edit.js';
import './checkpanel.js';  // the "Prüfen" panel under "Ordnen"
import './quadrangulate.js';
import './seamjoin.js';  // "Nähte angleichen": borders of neighbouring masks get the same points
import './uvpane.js';
import './modview.js';  // the bevel modifiers' preview, computed by Blender
import './modpanel.js';  // "Modifier": the bevel rows
import './straightpanel.js';  // the "Gerade" box: flat parts become exact planes
import './spacepanel.js';  // "Frei im Raum": the whole mask free in space
import './rigidpanel.js';  // "Starr": flat, rigid points (hard surface)  // the UV view next to the 3D view (Full mode)  // its button sits next to "Netz aufräumen"
import { saveMask } from './save.js';
import { maskById } from './state.js';
import { weldPairs } from './weld.js';
import { mk } from '../scene.js';

export function sharedPoints(m) {
  const others = mk.list.filter((x) => x.id !== m.id).flatMap((x) => x.v);
  return new Set(m.v.map((_, i) => i).filter((i) => others.some((q) => q.distanceTo(m.v[i]) < 1e-6)));
}

function collinear(m, face) {
  const origin = m.v[face[0]];
  const next = face.find(i => !m.v[i].equals(origin));
  if (next === undefined) return true;
  const direction = m.v[next].clone().sub(origin);
  return face.every(i => direction.clone().cross(m.v[i].clone().sub(origin)).lengthSq() === 0);
}

function cycleKey(face) {
  const first = face.indexOf(Math.min(...face));
  const cycle = [...face.slice(first), ...face.slice(0, first)];
  const reverse = [cycle[0], ...cycle.slice(1).reverse()];
  return [cycle.join(','), reverse.join(',')].sort()[0];
}

export function cleanupMask(m, deleteLoose) {
  if (m.wires?.length) throw new Error(window.chiselLang==='en'?'Cleanup would risk loose edges.':'Aufräumen könnte lose Kanten entfernen.');
  const first = new Map(), pairs = [];
  m.v.forEach((p,i) => {
    if (m.cutVerts?.has(i)) return;
    const key = [p.x,p.y,p.z].join(',');
    if (first.has(key)) pairs.push([i, first.get(key)]);
    else first.set(key,i);
  });
  const faceCount = m.faces.length;
  const merged = weldPairs(m,pairs,mk.selPts);
  const seen = new Set();
  m.faces = m.faces.filter(face => {
    if (collinear(m,face)) return false;
    const key = cycleKey(face);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  let loose = 0;
  if (deleteLoose) {
    const used = new Set([...m.faces.flat(), ...(m.cutVerts || [])]);
    if (m.mirror) for (const i of [...used]) used.add(m.mir[i]);
    loose = m.v.length - used.size;
    if (loose) { compact(m,used); mk.selPts.clear(); }
  }
  return {merged, loose, faces: faceCount - m.faces.length};
}

export function runCleanup() {
  const m = maskById(mk.sel);
  if (!m) return;
  const before = snapshot(m);
  let out;
  try { out = cleanupMask(m, $('cleanDelete').checked); } catch (err) {
    restore(m,before);
    maskStatus('Aufräumen fehlgeschlagen: ' + err.message,true);
    return;
  }
  if (!out.merged && !out.loose && !out.faces) {
    if (!$('cleanDelete').checked) {
      maskStatus('Aufgeräumt: nichts zu tun.');
    } else {
      const used=new Set(m.faces.flat());
      maskStatus(used.size<m.v.length
        ? 'Keine löschbaren losen Punkte. Schnitt- und Spiegelpunkte bleiben geschützt.'
        : 'Keine losen Punkte. Pole und verbundene Randpunkte gehören zum Netz.');
    }
    return;
  }
  mk.hover=mk.pick=mk.pathPreview=null;
  pushHistory(m,before);
  m.preciseFormEdit = true;
  mk.dirty.add(m.id);
  if (!saveMask(m, {}, { topologyOnly:true })) return;
  renderFolders();
  updateMaskBar();
  if (!out.merged && !out.faces && out.loose===1) maskStatus('Ein loser Punkt entfernt.');
  else maskStatus(`Aufgeräumt: ${out.merged} doppelte Punkte verbunden, ${out.faces} Flächen und ${out.loose} lose Punkte entfernt.`);
}
$('cleanRun').addEventListener('click', runCleanup);
$('cleanPoles').addEventListener('change', (e) => { mk.showPoles = e.target.checked; if (mk.sel) mk.dirty.add(mk.sel); });
