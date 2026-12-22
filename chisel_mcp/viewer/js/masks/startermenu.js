// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, hooks, isTyping, ui } from '../core.js';
import { loadFolders } from '../folders.js';
import { fold, framePoints, maskGroup, mk } from '../scene.js';
import { maskStatus, selectMask, setSelMode, updateMaskBar } from './bar.js';
import { fromServer, maskById } from './state.js';
import { setTool } from './tools.js';
import { clearSel, selectAll, startGrab, startScale, startRotate, modalKey, modalMove } from './select.js';
import { starterSelection, rememberStarter, discardStarter } from './starterundo.js';
import { starters } from './startershapes.js';
import { starterInput } from './starterinput.js';
import { changingGeometry } from './workmode.js';

function startTransform(mask, draft) {
  if (!draft || maskById(mk.sel) !== mask || changingGeometry(mk)) return;
  const start = {scale:startScale, grab:startGrab, rotate:startRotate}[draft.kind];
  start();
  const md = mk.modal;
  if (md?.m !== mask || md.kind !== draft.kind) return;
  if (draft.axis) modalKey({key:draft.axis});
  if (draft.entry) {
    const {entry, exact, sign, incomplete} = draft;
    Object.assign(md, {entry, exact, sign, incomplete});
    modalMove(mk.mouse);
  }
  if (draft.confirmed) modalKey({key:'Enter'});
}

// All starters share the cube's folder, origin, persistence and framing path.
async function createShape(shape, subdivide) {
  const previous = starterSelection();
  const scope = ui.state.reference_scope;
  const sameProject = () => ui.state?.reference_scope === scope && ui.state?.project === previous.project;
  const here = () => sameProject() && ui.mode === 'full' && !mk.sculpting &&
    mk.sel === previous.edit && mk.prepareMask === previous.prepare;
  const input = starterInput();
  const capture = e => {
    if (!here() || isTyping(e.target)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    input.key(e);
  };
  const panels = [$('editStudioHead'), $('editShelf'), $('vp')].filter(el => !el.inert);
  let folder, result;
  mk.starterPending = true;
  window.addEventListener('keydown', capture, true);
  for (const el of panels) el.inert = true;
  try {
    const geometry = shape.make(subdivide);
    const origin = geometry.verts[0].map((_, axis) => {
      const values = geometry.verts.map(point => point[axis]);
      return (Math.min(...values) + Math.max(...values)) / 2;
    });
    const names = new Set(fold.list.filter(f => f.parent == null).map(f => f.name.toLowerCase()));
    let name = 'Polygon';
    for (let n = 2; names.has(name.toLowerCase()); n++) name = 'Polygon ' + n;
    folder = await api('/api/folders', {method:'POST',body:JSON.stringify({name,origin,scope})});
    if (!here()) throw new Error('Projekt gewechselt.');
    const label = window.chiselT(shape.label);
    result = await api('/api/masks',{method:'POST',body:JSON.stringify({
      ...geometry,folder:folder.id,name:label,color:'#858687',scope,
    })});
  } catch (err) {
    let message = err.message;
    if (folder && sameProject()) {
      try { await discardStarter(previous.project, folder.id); }
      catch (cleanup) { message += ' ' + cleanup.message; }
      if (sameProject()) loadFolders();
    }
    if (here()) {
      const interrupted = input.take();
      if (interrupted && !interrupted.confirmed) clearSel();
      maskStatus(message,true);
    }
    return;
  } finally {
    window.removeEventListener('keydown', capture, true);
    for (const el of panels) el.inert = false;
    mk.starterPending = false;
  }
  if (!here() || changingGeometry(mk)) return;
  // Invalidate earlier mask reads. Folder refresh must not delay selection.
  mk.joinEpoch = (mk.joinEpoch || 0) + 1;
  if (!fold.list.some(f => f.id === folder.id)) fold.list.push(folder);
  if (!maskById(result.id)) mk.list.push(fromServer(result));
  const mask = maskById(result.id);
  if (mask.folder !== folder.id || (mask.changed || mask.created) !== (result.changed || result.created)) return;
  rememberStarter(mask, folder.id, previous);
  fold.sel = folder.id;
  fold.hidden = false;
  maskGroup.visible = true;
  $('empty').hidden = true;
  $('editGroupColors').checked = mk.groupColors = true;
  setTool('edit');
  selectMask(mask.id);
  if (mk.sel !== mask.id) return;
  setSelMode(previous.edit ? previous.mode : 'f');
  selectAll('all');
  framePoints(mask.v);
  hooks.fullNote?.();
  startTransform(mask, input.take());
  if (result.blender_warning) maskStatus(result.blender_warning,true);
}

export function installStarters(toggle, panel, close) {
  const subdivide = $('editSubdivide');
  subdivide.checked = false;
  let pending = false;
  panel.addEventListener('click', async event => {
    const shape = starters.get(event.target.closest('button')?.dataset.shape);
    if (panel.hidden || toggle.disabled || pending || changingGeometry(mk) || !shape) return;
    pending = toggle.disabled = true;
    toggle.dataset.pending = '1';
    close();
    try { await createShape(shape, subdivide.checked); }
    finally { delete toggle.dataset.pending; pending = false; updateMaskBar(); }
  });
  return blocked => {
    toggle.disabled = pending || blocked;
    if (toggle.disabled && !panel.hidden) close();
  };
}
