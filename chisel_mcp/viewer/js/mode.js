// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, ui } from './core.js';
import { closeCtx, loadFolders, updateMarkers } from './folders.js';
import { updateMaskBar } from './masks/bar.js';
import { hideMasks, showMasks } from './masks/state.js';
import { loadVersion } from './scene.js';
import { applyLook } from './look.js';

export function setMode(mode) {
  ui.mode = mode;
  document.querySelectorAll('#modes button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('bannerWatch').hidden = mode !== 'watch';
  $('bannerFull').hidden = mode !== 'full';
  const full = mode === 'full';
  document.body.classList.toggle('full-ui', full);
  $('layersCard').hidden = !full;
  if (full) { loadFolders(); showMasks(); } else { closeCtx(); $('folderForm').hidden = true; updateMarkers(); hideMasks(); updateMaskBar(); }
  applyLook();
  if (mode === 'watch' && ui.state?.active && ui.viewing !== ui.state.active) loadVersion(ui.state.active);
}
