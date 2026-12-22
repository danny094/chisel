// SPDX-License-Identifier: AGPL-3.0-or-later
import { api, hooks, ui } from '../core.js';
import { loadFolders } from '../folders.js';
import { fold, mk } from '../scene.js';
import { maskStatus, selectMask, setSelMode, updateMaskBar } from './bar.js';
import { snapshot } from './edit.js';
import { awaitMaskSaves } from './save.js';
import { maskById, loadMasks } from './state.js';

export function starterSelection() {
  return {project:ui.state.project, folder:fold.sel, edit:mk.sel, active:mk.active,
    objects:[...mk.objSel], mode:mk.selMode, prepare:mk.prepareMask};
}

export function rememberStarter(mask, folder, previous) {
  mk.history.set(mask.id, [{...snapshot(mask), starter:{folder, previous}}]);
}

export function discardStarter(project, folder, mask, revision) {
  return api('/api/masks/starter/undo', {method:'POST', body:JSON.stringify({project, folder, mask, revision})});
}

hooks.undoStarter = async (m, {folder, previous}) => {
  if (mk.joinPending || mk.drag || mk.modal || mk.creating) return;
  mk.joinPending = new Set([m.id]);
  mk.pending++;
  updateMaskBar();
  let result;
  try {
    await awaitMaskSaves([m.id]);
    if (maskById(mk.sel) !== m || ui.state.project !== previous.project) return;
    result = await discardStarter(previous.project, folder, m.id, m.changed || m.created);
    mk.joinEpoch = (mk.joinEpoch || 0) + 1;
    mk.list = mk.list.filter(item => item !== m);
    mk.dirty.add(m.id);
    mk.history.delete(m.id);
    mk.future.delete(m.id);
  } catch (err) {
    maskStatus(err.message,true);
    mk.reload = true;
  } finally {
    mk.joinPending = null;
    mk.pending--;
    if (!mk.pending && mk.reload) { mk.reload = false; await loadMasks(); }
    updateMaskBar();
  }
  if (!result || ui.state.project !== previous.project) return;
  fold.sel = previous.folder;
  await loadFolders();
  selectMask(maskById(previous.edit)?.id || null);
  if (mk.sel) setSelMode(previous.mode);
  else {
    mk.objSel = new Set(previous.objects.filter(id => maskById(id)));
    mk.active = maskById(previous.active)?.id || null;
    mk.prepareMask = previous.prepare;
  }
  updateMaskBar();
  if (result.blender_warning) maskStatus(result.blender_warning,true);
};
