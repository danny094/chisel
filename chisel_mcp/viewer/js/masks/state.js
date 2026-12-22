// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { readGroups } from './facegroups.js';
import { snapshot } from './edit.js';
import { trackMods } from './modifiers.js';
import { trackRules } from './ruletracking.js';
import { $, api, hooks, ui } from '../core.js';
import { mirrorFrame, mirrorVisible } from './editmirror.js';
import { renderFolders } from '../folders.js';
import { cancelCreate, selectMask, updateMaskBar } from './bar.js';
import { disposeMaskView, draped } from './draw.js';
import { dropSurface } from './surface.js';
import { clips, controls, frame, maskGroup, mk, referenceMesh, selectClip, toThree } from '../scene.js';

// ------------------------------------------------------ masks (Full Mode part 2)
// A mask is the person's own net lying on the original (like a retopo cage, edited like paths in Illustrator):
// 4 clicks make the first quad, dragging a border edge grows the net, a click on an edge adds a point, a point
// glides on the surface, two points of one face clicked one after the other get connected, right click deletes a
// point and a point dropped on another merges them. "Spiegeln" repeats every change across X = 0 (left/right),
// keeping a partner for each point. Each finished step is saved at once; the server mirrors it into Blender
// (folder = collection, mask = object). The net is drawn draped onto the surface, so it hugs the original.
export const maskById = (id) => mk.list.find((m) => m.id === id) || null;
export const masksOf = (fid) => mk.list.filter((m) => m.folder === fid);
export const masksOffKey = () => `chisel-masks-off:${ui.state?.project || ''}`;
export const ekey = (a, b) => (a < b ? a + ',' + b : b + ',' + a);

export function fromServer(m) {
  const n = m.verts.length;
  const out = { ...m, v: m.verts.map(toThree), faces: m.faces.map((f) => f.slice()),
    mir: Array.isArray(m.mir) && m.mir.length === n ? m.mir.slice() : m.verts.map((_, i) => i) };
  readGroups(out,m.face_groups);
  if (m.topology_locked || m.sculpt_attributes) out.boundFaces=JSON.stringify(m.faces);
  out.preciseFormEdit = Object.hasOwn(m,'form_rules');
  out.cutVerts = new Set(m.cut_verts);
  // rigid points (hard surface, rigid.js): per point the index of its plane or -1; planes in viewer coordinates
  out.rigid = Array.isArray(m.rigid) && m.rigid.length === n ? m.rigid.slice() : null;
  out.planes = out.rigid && Array.isArray(m.planes) ? m.planes.map((q) => ({ o: toThree(q.o), n: toThree(q.n).normalize() })) : [];
  if (out.mirror && !(out.space && out.grouped)) {  // middle points that drifted a little (older versions) go back onto X = 0
    out.v.forEach((p, i) => { if (out.mir[i] === i && Math.abs(p.x) < 5e-4) p.x = 0; });
  }
  // bevel modifiers (modifiers.js): the cage stays sharp, they name its edges
  out.modifiers = Array.isArray(m.modifiers) ? structuredClone(m.modifiers) : [];
  out.straight = m.straight || null;  // the "Gerade" box (straightpanel.js)
  out.smooth = m.smooth ? structuredClone(m.smooth) : null;  // the binding "Glatt" (smoothbind.js)
  out.space = !!m.space;  // "Frei im Raum" (spacepanel.js): no point is laid onto the model
  trackMods(out);
  if (out.form_rules) trackRules(out,snapshot(out));
  return out;
}

export async function loadMasks() {
  if (mk.drag || mk.pending) { mk.reload = true; return; }  // never pull the net from under the cursor
  const epoch = mk.joinEpoch;
  let list;
  try { list = (await api('/api/masks')).masks || []; } catch { return; }
  if (epoch !== mk.joinEpoch) return;  // a GET started before a join may still contain its sources
  if (mk.drag || mk.pending) { mk.reload = true; return; }  // something started meanwhile: try again later
  // compare with the list as it is NOW (a mask made while the request ran is already in it): keep every object
  // that is up to date, so a gesture never edits a stale copy
  const old = new Map(mk.list.map((m) => [m.id, m]));
  mk.list = list.map((m) => {
    const o = old.get(m.id);
    // Bridge holds only a detached preview. A newer revision supersedes it immediately.
    if (o && mk.modal?.kind==='bridge' && mk.modal.m===o && (o.changed||o.created)!==(m.changed||m.created)) {
      mk.modal.stale=true;
      mk.modal.plan=mk.modal.first=mk.modal.second=mk.modal.hover=null;
      mk.modal.problem=true;
      mk.modal.label=window.chiselT('Netz geändert. Überbrücken erneut starten.');
      mk.modal.hint='Esc';
      mk.dirty.add(o.id);
    }
    if (o && (o.unsavedEdit || (mk.modal?.m === o && !(mk.modal.kind==='bridge' && mk.modal.stale)) || mk.objModal?.items.some(it => it.m === o))) return o;
    if(o && o.space && o.grouped && (o.changed || o.created)===(m.changed || m.created) && o.name!==m.name) o.name=m.name;
    if (o && ((o.changed || o.created) === (m.changed || m.created) || (o.changed || o.created) > (m.changed || m.created))) return o;
    // A newer server copy can also arrive by event after a lost join response.
    if (o && (mk.joinPending?.has(m.id) || JSON.stringify(o.faces) !== JSON.stringify(m.faces))) {
      mk.history.delete(m.id);
      mk.future.delete(m.id);
      // Object-level snapshots can also predate a join performed in a second viewer.
      if (mk.objUndo) mk.objUndo = mk.objUndo.filter(step =>
        !step.items?.some(([id]) => id === m.id) && !(step.kind === 'created' && step.ids.includes(m.id)));
    }
    mk.dirty.add(m.id);
    return fromServer(m);
  });
  for (const id of old.keys()) if (!maskById(id)) mk.dirty.add(id);
  const current=maskById(mk.sel);
  if (current && mirrorVisible(current)) {
    const id=mirrorFrame(current).id;
    if (id && maskById(id)!==old.get(id)) mk.dirty.add(current.id);
  }
  try { mk.off = new Set(JSON.parse(localStorage.getItem(masksOffKey()) || '[]')); } catch { mk.off = new Set(); }
  for (const id of [...mk.objSel]) if (!maskById(id)) mk.objSel.delete(id);
  if (mk.active && !maskById(mk.active)) mk.active = null;
  if (mk.sel && !maskById(mk.sel)) selectMask(null);
  if (!referenceMesh && mk.list.some(m => m.grouped && m.space)) { $('empty').hidden = true; frame(); hooks.fullNote?.(); }
  renderFolders();
  updateMaskBar();
}

export function showMasks() {
  maskGroup.visible = true;
  loadMasks().then(() => { for (const m of mk.list) mk.dirty.add(m.id); });
}

export function hideMasks() {
  cancelCreate();
  selectMask(null);
  maskGroup.visible = false;
  controls.enabled = true;
  mk.drag = null;
  for (const id of [...mk.views.keys()]) disposeMaskView(id);
  dropSurface();
  if (mk.posed && clips.length) selectClip(Number($('clip').value) || 0);
  mk.posed = false;
}

(hooks.modelLoaded ||= []).push(() => {  // a new model: rebuild the surface, show masks in Full Mode
  dropSurface();
  if (ui.mode === 'full') showMasks();
});
