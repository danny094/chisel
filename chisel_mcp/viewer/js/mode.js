// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, hooks, ui } from './core.js';
import { closeCtx, loadFolders, updateMarkers } from './folders.js';
import { updateMaskBar } from './masks/bar.js';
import { hideMasks, showMasks } from './masks/state.js';
import { mk, loadVersion, root } from './scene.js';
import { applyLook } from './look.js';

export function setMode(mode) {
  const changeSource = (ui.mode === 'full') !== (mode === 'full');
  ui.mode = mode;
  document.querySelectorAll('#modes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('bannerWatch').hidden = mode !== 'watch';
  $('bannerFull').hidden = mode !== 'full';
  const full = mode === 'full';
  document.body.classList.toggle('full-ui', full);
  $('layersCard').hidden = !full;
  if (full) { loadFolders(); showMasks(); } else { closeCtx(); $('folderForm').hidden = true; updateMarkers(); hideMasks(); updateMaskBar(); }
  applyLook();
  for (const fn of hooks.mode || []) fn(mode);
  // Watch follows the agent; Full Mode edits what is in Blender NOW, so both show the current state
  const target = (mode === 'watch' || full) ? ui.state?.active : ui.viewing;
  if (target && (changeSource || ui.viewing !== target)) loadVersion(target);
  fullNote();
}

// Full Mode: masks are drawn on the model shown here and belong to what is in Blender. Say so when the two differ
// (an older version is shown) or when Blender holds no model at all (a mask would lie on nothing there).
export function fullNote() {
  const note = $('fullNote');
  const back = $('fullShowActive');
  if (!note) return;
  let text = '';
  const active = ui.state?.active;
  if (ui.mode === 'full' && active && ui.viewing && ui.viewing !== active) {
    text = `Du siehst ${ui.viewing}, Blender ist bei ${active}. Masken gehören zum aktuellen Stand.`;
  } else if (ui.mode === 'full' && root && ui.viewing === active) {
    let meshes = 0;
    root.traverse((o) => { if (o.isMesh) meshes++; });
    if (!meshes && !mk.list.some(m => m.grouped && m.space)) text = 'In Blender liegt gerade kein Modell. Masken brauchen das Modell, auf dem sie liegen.';
  }
  note.textContent = text;
  note.hidden = !text;
  back.hidden = !(ui.mode === 'full' && active && ui.viewing && ui.viewing !== active);
}
(hooks.modelLoaded ||= []).push(fullNote);
hooks.fullNote = fullNote;
$('fullShowActive')?.addEventListener('click', () => { if (ui.state?.active) loadVersion(ui.state.active); });
