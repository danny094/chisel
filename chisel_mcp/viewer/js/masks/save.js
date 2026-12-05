// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, showError } from '../core.js';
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
/** the rigid points and their planes as the server stores them (Blender coordinates); none rigid: rigid null */
export function rigidBody(m) {
  const rigid = m.rigid?.some((r) => r >= 0) ? m.rigid.map((r) => (r == null ? -1 : r)) : null;
  return { ...(m.form_rules || m.preciseFormEdit ? { form_rules: m.form_rules || null } : {}), rigid, planes: rigid ? m.planes.map((q) => ({ o: toBlender(q.o), n: [q.n.x, -q.n.z, q.n.y] })) : undefined };
}

export function saveMask(m, extra = {}, { topologyOnly = false } = {}) {
  if (m.form_rules || m.straight) {
    try {
      if (m.form_rules) reconcileRules(m);
      const n = topologyOnly ? 0 : autoStraight(m);  // "Gerade" on: new flat faces join the planes (straightauto.js)
      if (n) maskStatus(`Gerade: ${n} neue ${n === 1 ? 'Fläche' : 'Flächen'} eingeordnet.`);
      if (m.form_rules) checkShape(m);
    }
    catch (err) {
      const history = mk.history.get(m.id), before = lastRuleState(m) || history?.at(-1);
      if (before) {
        if (history?.length && JSON.stringify(history.at(-1)) === JSON.stringify(before)) history.pop();
        restore(m,before);
      }
      mk.dirty.add(m.id); maskStatus(err.message,true); return false;
    }
  }
  checkSymmetry(m);
  if (!topologyOnly) rigidEnforce(m);  // rigid points: on their planes, new ones decided (rigid.js)
  reconcileSmooth(m);  // binding "Glatt": the list follows the points, then they lie on the smoothed model
  if (!topologyOnly) settleSmooth(m);
  reconcileMods(m);  // bevel edges follow their points over the renumbering (modifiers.js)
  const body = JSON.stringify({ verts: m.form_rules || m.preciseFormEdit || m.smooth || m.space || m.cutVerts?.size || m.cut_verts?.length ? m.v.map(p => [p.x, -p.z, p.y]) : m.v.map(toBlender), cut_verts: [...(m.cutVerts || [])], faces: m.faces, mir: m.mir, mirror: m.mirror, ...rigidBody(m), ...modsBody(m), ...extra });
  trackRules(m,m.form_rules ? snapshot(m) : null);
  return queueMask(m,body);
}

// Changing a modifier row writes its metadata only and shares the geometry save queue.
export function saveModifiers(m) {
  return queueMask(m,JSON.stringify({modifiers:modsBody(m).modifiers}));
}
function queueMask(m,body) {
  mk.pending++;
  mk.saving = mk.saving.then(async () => {
    try {
      const res = await api(`/api/masks/${m.id}`, { method: 'POST', body });
      m.changed = res.changed; m.cut_verts = res.cut_verts;
      if (res.blender_warning) maskStatus(res.blender_warning, true);
    } catch (err) { maskStatus(err.message, true); }
    mk.pending--;
    if (!mk.pending && mk.reload) { mk.reload = false; loadMasks(); }
  });
  updateMaskBar();
  return true;
}
export async function patchMask(m, changes) {
  try {
    const res = await api(`/api/masks/${m.id}`, { method: 'POST', body: JSON.stringify(changes) });
    Object.assign(m, { name: res.name, color: res.color, mirror: res.mirror, changed: res.changed });
    mk.dirty.add(m.id);
    if (res.blender_warning) maskStatus(res.blender_warning, true);
  } catch (err) { showError(err.message); }
  renderFolders();
  updateMaskBar();
}
mk.future = new Map();
export function undoMask() {
  const m = maskById(mk.sel);
  const h = m && mk.history.get(m.id);
  if (!h || !h.length) { maskStatus('Nichts mehr rückgängig zu machen.'); return; }
  const f = mk.future.get(m.id) || [];
  mk.future.set(m.id, f);
  restoreStep(m,h.pop(),f);
}
function restoreStep(m,step,inverse) {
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
  restoreStep(m,f.pop(),h);
}
