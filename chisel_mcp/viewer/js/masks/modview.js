// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { readGroups, groupIds } from './facegroups.js';
// Retopo uses mapped hits on the evaluated surface. Free Edit keeps its own cage.
import { freeMesh } from './workmode.js';
import { mk } from '../scene.js';
import { preserveBevel } from './editguard.js';
import { bevelScope } from './bevelscope.js';
import { bevelCage } from './modifiers.js';
import { selectionFor } from './selection.js';
import { ekey } from './state.js';

const entries = new WeakMap();
const modsOf = m => mk.modPreview?.id === m.id ? mk.modPreview.mods : m.modifiers;
export const previewOn = m => !!m && modsOf(m)?.some(mod => mod.show !== false);
export const previewInput = m => !freeMesh(m) && previewOn(m);
const cageKey = m => JSON.stringify([m.edit_guard,m.isolation && [...m.isolation.groups],m.v,m.faces,m.grouped ? groupIds(m) : null,m.mir,m.mirror,m.rigid,m.planes,m.form_rules,[...(m.cutVerts || [])]]);
const signature = (m,mods) => JSON.stringify(mods) + cageKey(m);
export const previewError = m => entries.get(m)?.error;
export const evaluated = m => previewOn(m) ? entries.get(m)?.mesh : null;
export const previewReady = m => !!evaluated(m) && mk.views.get(m.id)?.userData.preview === evaluated(m) && entries.get(m).done === signature(m,modsOf(m));

async function update(m, mods) {
  let e = entries.get(m);
  if (!e) { e = {}; entries.set(m,e); }
  if (e.busy) return;  // one evaluation at a time; when it is back, the next draw asks for the newest values
  const key = signature(m,mods);
  if (e.done === key) return;
  e.busy = true;
  const draft = mk.modal?.modifier && mk.modal.m === m ? mk.modal : null;
  const cage = cageKey(m);
  try {
    const r = await bevelCage(m,mods);
    // An answer for older values of the same running Ctrl+B is still shown (the mouse may never stop, and
    // dropping each one froze the preview); the next draw then asks again. Esc, Enter, undo or another mask end
    // the draft, so their late answers are dropped.
    const current = signature(m,modsOf(m)) === key || (draft && mk.modal === draft && cageKey(m) === cage);
    if (entries.get(m) !== e || !previewOn(m) || !current) return;
    const baseVertex = new Map(), baseFace = new Map();
    // A copied origin may occur more than once. Only a unique correspondence is editable.
    const vmap = r.vmap.slice(), fmap = r.fmap.slice();
    for (const i of r.ambiguous_v) vmap[i] = null;
    for (const i of r.ambiguous_f) fmap[i] = null;
    vmap.forEach((v,i) => { if (v != null) baseVertex.set(v,i); });
    fmap.forEach((f,i) => { if (f != null) baseFace.set(f,i); });
    const baseEdges = new Set(m.faces.flatMap(f => f.map((a,k) => ekey(a,f[(k+1)%f.length]))));
    const visibleEdges = new Set(r.faces.flatMap(f => f.map((a,k) => ekey(a,f[(k+1)%f.length]))));
    const scope=bevelScope(m,r,mods);
    if (m.isolation && !scope) throw Error('Bevel-Zuordnung unklar. Vorschau verworfen.');
    if (!preserveBevel(m,r)) throw Error('Geschützte Geometrie betroffen. Aktion abgebrochen.');
    e.cage = cage;
    e.mesh = {...m,...r,vmap,fmap,scope,native:r,base:m,baseVertex,baseFace,baseEdges,visibleEdges,cutVerts:new Set(r.cut_verts),
      planes:[],rigid:null,smooth:null,modifiers:[]};
    readGroups(e.mesh,r.face_groups);
    e.error = null;
    if (draft) window.dispatchEvent(new CustomEvent('chisel-modpreview', { detail: { m, mods, widths: r.widths || [] } }));
  } catch (err) {
    if (entries.get(m) !== e || !previewOn(m) || key !== signature(m,modsOf(m))) return;
    e.mesh = null; e.error = err.message;
  } finally { e.busy = false; if (entries.get(m) === e && mk.list.includes(m)) mk.dirty.add(m.id); }
  e.done = key;
}
// Redraws (including a changed modifier parameter) invalidate the evaluation.
// An idle viewport never hashes its complete topology on a timer.
export function meshForDraw(m) {
  if (!previewOn(m)) { entries.delete(m); return m; }
  // Never submit a transient extrude/knife cage to the bevel service.
  if (freeMesh(m) && mk.sel===m.id && (mk.drag || (mk.modal && !mk.modal.modifier))) return m;
  update(m,modsOf(m));
  const entry=entries.get(m);
  if (freeMesh(m) && entry?.done!==signature(m,modsOf(m)) &&
      !(mk.modal?.modifier && entry?.cage===cageKey(m))) return null;
  return evaluated(m);
}

export function baseElement(mesh, mode, id) {
  if (mode === 'v') return mesh.baseVertex.get(id);
  if (mode === 'f') return mesh.baseFace.get(id);
  const [a,b] = id.split(',').map(i => mesh.baseVertex.get(Number(i)));
  if (a != null && b != null && mesh.baseEdges.has(ekey(a,b))) return ekey(a,b);
}

export function displayedElement(mesh, mode, id) {
  if (mode === 'v') return mesh.vmap[id];
  if (mode === 'f') return mesh.fmap[id];
  const [a,b] = id.split(',').map(i => mesh.vmap[Number(i)]);
  if (a != null && b != null && mesh.visibleEdges.has(ekey(a,b))) return ekey(a,b);
}

export function editableSelection(m) {
  if (!previewReady(m)) return false;
  const sel = selectionFor(m), mesh = evaluated(m);
  if (sel?.selected.size && ![...sel.selected].every(id => displayedElement(mesh,mk.selMode,id) != null)) return false;
  const loose = sel?.selected.size ? sel.loose : mk.selPts;
  return [...loose].every(i => mesh.vmap[i] != null);
}
