// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, showError } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { restore, snapshot } from './edit.js';
import { loadMasks, maskById } from './state.js';
import { mk, toBlender } from '../scene.js';
import { checkSymmetry } from './symmetry.js';

// ---- saving: one request per finished step, in order
mk.pending = 0;
export function saveMask(m, extra = {}) {
  checkSymmetry(m);
  const body = JSON.stringify({ verts: m.v.map(toBlender), faces: m.faces, mir: m.mir, mirror: m.mirror, ...extra });
  mk.pending++;
  mk.saving = mk.saving.then(async () => {
    try {
      const res = await api(`/api/masks/${m.id}`, { method: 'POST', body });
      m.changed = res.changed;
      if (res.blender_warning) maskStatus(res.blender_warning, true);
    } catch (err) { maskStatus(err.message, true); }
    mk.pending--;
    if (!mk.pending && mk.reload) { mk.reload = false; loadMasks(); }
  });
  updateMaskBar();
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
  f.push(snapshot(m));
  mk.future.set(m.id, f);
  restore(m, h.pop());
  mk.selPts?.clear();
  mk.pick = null;
  mk.dirty.add(m.id);
  saveMask(m);
  renderFolders();
}
export function redoMask() {  // Ctrl+Shift+Z / Ctrl+Y
  const m = maskById(mk.sel);
  const f = m && mk.future.get(m.id);
  if (!f || !f.length) { maskStatus('Nichts wiederherzustellen.'); return; }
  const h = mk.history.get(m.id) || [];
  h.push(snapshot(m));
  mk.history.set(m.id, h);
  restore(m, f.pop());
  mk.selPts?.clear();
  mk.pick = null;
  mk.dirty.add(m.id);
  saveMask(m);
  renderFolders();
}
