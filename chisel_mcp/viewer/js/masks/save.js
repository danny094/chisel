// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { guardIntact, guardConflict } from './editguard.js';
import { hiddenIntact, isolateGroups } from './groupview.js';
import { groupIds, readGroups } from './facegroups.js';
import { $, api, hooks, showError } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { restore, snapshot } from './edit.js';
import { loadMasks, maskById } from './state.js';
import { mk, toBlender } from '../scene.js';
import { checkShape } from './formrules.js';
import { lastRuleState, trackRules, reconcileRules } from './ruletracking.js';
import { rigidEnforce } from './rigid.js';
import { checkSymmetry } from './symmetry.js';
import { modsBody, reconcileMods } from './modifiers.js';
import { autoStraight } from './straightauto.js';
import { reconcileSmooth, settleSmooth } from './smoothbind.js';

// ---- saving: one request per finished step, in order
mk.pending = 0;
const failed = new Map();

export async function awaitMaskSaves(ids = null) {
  let tail;
  do { tail = mk.saving; await tail; } while (tail !== mk.saving);
  for (const [id, failure] of failed) {
    if (maskById(id) !== failure.mask) { failed.delete(id); continue; }
    if (!ids || ids.includes(id)) {
      throw new Error('Maskenänderung nicht gespeichert. ' + failure.message);
    }
  }
}
/** the rigid points and their planes as the server stores them (Blender coordinates); none rigid: rigid null */
export function rigidBody(m) {
  const rigid = m.rigid?.some((r) => r >= 0) ? m.rigid.map((r) => (r == null ? -1 : r)) : null;
  return { ...(m.form_rules || m.preciseFormEdit ? { form_rules: m.form_rules || null } : {}), rigid, planes: rigid ? m.planes.map((q) => ({ o: toBlender(q.o), n: [q.n.x, -q.n.z, q.n.y] })) : undefined };
}

export function prepareMaskSave(m, extra = {}, { topologyOnly = false, draft = false } = {}) {
  if (m.form_rules || m.straight) {
    try {
      if (m.form_rules) reconcileRules(m);
      const n = topologyOnly ? 0 : autoStraight(m);  // "Gerade" on: new flat faces join the planes (straightauto.js)
      if (n) maskStatus(`Gerade: ${n} neue ${n === 1 ? 'Fläche' : 'Flächen'} eingeordnet.`);
      if (m.form_rules) checkShape(m);
    }
    catch (err) {
      const history = draft ? null : mk.history.get(m.id), before = draft ? null : lastRuleState(m) || history?.at(-1);
      if (before) {
        if (history?.length && JSON.stringify(history.at(-1)) === JSON.stringify(before)) history.pop();
        restore(m,before);
      }
      if (!draft) mk.dirty.add(m.id);
      maskStatus(err.message,true); return false;
    }
  }
  checkSymmetry(m);
  if (!topologyOnly) rigidEnforce(m);  // rigid points: on their planes, new ones decided (rigid.js)
  reconcileSmooth(m);  // binding "Glatt": the list follows the points, then they lie on the smoothed model
  if (!topologyOnly) settleSmooth(m);
  reconcileMods(m);  // bevel edges follow their points over the renumbering (modifiers.js)
  const body = JSON.stringify({ ...(m.edit_guard ? {edit_guard:m.edit_guard} : {}), object_origin: m.object_origin, object_rotation:m.object_rotation, verts: m.form_rules || m.preciseFormEdit || m.smooth || m.space || m.cutVerts?.size || m.cut_verts?.length ? m.v.map(p => [p.x, -p.z, p.y]) : m.v.map(toBlender), cut_verts: [...(m.cutVerts || [])], faces: m.faces, face_groups: groupIds(m), mir: m.mir, mirror: m.mirror, ...rigidBody(m), ...modsBody(m), ...extra });
  trackRules(m,m.form_rules ? snapshot(m) : null);
  return body;
}

export function saveGroups(m) {
  if (m.unsavedEdit) return saveMask(m, {}, {topologyOnly:true});
  return queueMask(m,JSON.stringify({face_groups:groupIds(m),edit_guard:m.edit_guard || null}),true);
}

export function saveMask(m, extra, options) {
  const step=m.checkStep;
  delete m.checkStep;
  const body = prepareMaskSave(m, extra, options);
  if (step && body) {
    const hidden=m.isolation && !hiddenIntact(m,step);
    if (hidden || (step.edit_guard && (!guardIntact(step,m,options?.vertexMap) || guardConflict(m)))) {
      const history=mk.history.get(m.id);
      if (history?.at(-1)===step) history.pop();
      restore(m,step);
      mk.selPts.clear();
      mk.dirty.add(m.id);
      maskStatus(hidden ? 'Verborgene Geometrie betroffen. Erst alles zeigen.' : 'Geschützte Geometrie betroffen. Aktion abgebrochen.',true);
      return false;
    }
  }
  if (m.isolation) isolateGroups(m,m.isolation.groups);
  return body ? queueMask(m,body) : false;
}

// Changing a modifier row writes its metadata only and shares the geometry save queue.
export function saveModifiers(m) {
  return queueMask(m,JSON.stringify({modifiers:modsBody(m).modifiers}), true);
}
// Geometry and metadata share the queue and the same compare-and-set revision.
const conflict = 'Mask revision changed. Reload the masks before saving.';
function enqueue(m, body, modifiersOnly, metadata) {
  if (mk.joinPending?.has(m.id) || maskById(m.id) !== m) return false;
  mk.pending++;
  mk.saving = mk.saving.then(async () => {
    try {
      const revision = m.changed || m.created;
      if (!revision || maskById(m.id) !== m) throw new Error(conflict);
      const headers = { 'X-Chisel-Mask-Revision': revision };
      const res = await api('/api/masks/' + m.id, { method: 'POST', body, headers });
      if (res.id !== m.id || !res.changed || res.changed === revision ||
          maskById(m.id) !== m || (m.changed || m.created) !== revision) throw new Error(conflict);
      m.changed = res.changed;
      if (metadata) {
        Object.assign(m, { name: res.name, color: res.color, folder: res.folder });
        mk.dirty.add(m.id);
      } else {
        m.cut_verts = res.cut_verts;
        if (!modifiersOnly || failed.get(m.id)?.modifiersOnly) {
          failed.delete(m.id);
          delete m.unsavedEdit;
        }
      }
      if (res.blender_warning) maskStatus(res.blender_warning, true);
      return true;
    } catch (err) {
      if (metadata) {
        showError(err.message);
        mk.reload = true;
      } else {
        m.unsavedEdit = true;
        if (!failed.has(m.id) || !modifiersOnly) failed.set(m.id, {message:err.message, modifiersOnly, mask:m});
        maskStatus(err.message, true);
      }
      return false;
    } finally {
      mk.pending--;
      if (!mk.pending && mk.reload) { mk.reload = false; loadMasks(); }
    }
  });
  updateMaskBar();
  return mk.saving;
}
function queueMask(m, body, modifiersOnly = false) {
  return !!enqueue(m, body, modifiersOnly, false);
}
export async function patchMask(m, changes) {
  const pending = enqueue(m, JSON.stringify(changes), false, true);
  if (!pending) { showError(conflict); return false; }
  const ok = await pending;
  renderFolders();
  updateMaskBar();
  return ok;
}
mk.future = new Map();
export function undoMask() {
  const m = maskById(mk.sel);
  const h = m && mk.history.get(m.id);
  if (!h || !h.length) { maskStatus('Nichts mehr rückgängig zu machen.'); return; }
  const f = mk.future.get(m.id) || [];
  mk.future.set(m.id, f);
  if (h.at(-1).preset) return hooks.restorePreset(m,h,f);
  restoreStep(m,h.pop(),f);
}
function restoreStep(m,step,inverse) {
  delete m.checkStep;
  if (m.isolation) isolateGroups(m,null);
  if (step.groupsOnly) {
    inverse.push({groupsOnly:true, face_groups:groupIds(m), edit_guard:m.edit_guard});
    m.edit_guard=step.edit_guard || null;
    readGroups(m,step.face_groups);
    mk.dirty.add(m.id);
    saveGroups(m);
    return;
  }
  inverse.push({...snapshot(m),modifiersOnly:step.modifiersOnly});
  if (step.modifiersOnly) m.modifiers = structuredClone(step.modifiers);
  else restore(m,step);
  mk.selPts?.clear();
  mk.pick = null;
  mk.dirty.add(m.id);
  if (step.modifiersOnly) saveModifiers(m); else saveMask(m);
  renderFolders();
}
export function redoMask() {  // Ctrl+Shift+Z / Ctrl+Y
  const m = maskById(mk.sel);
  const f = m && mk.future.get(m.id);
  if (!f || !f.length) { maskStatus('Nichts wiederherzustellen.'); return; }
  const h = mk.history.get(m.id) || [];
  mk.history.set(m.id, h);
  if (f.at(-1).preset) return hooks.restorePreset(m,f,h);
  restoreStep(m,f.pop(),h);
}
