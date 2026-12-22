// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Chisel viewer entry: loads the modules (each wires its own controls), then starts the loop and the data.
// The modules live in js/ (masks/ = the mask editor); see js/README.md for the map.
import { showError } from './js/core.js';
import './js/icons.js';
import { camera, controls, mk } from './js/scene.js';
import './js/gizmo.js';
import './js/rig/studio.js';
import './js/references.js';
import './js/reference-studio.js';
import { tick } from './js/loop.js';
import './js/notes.js';
import './js/paint.js';
import './js/versions.js';
import './js/objects.js';
import './js/bottomdock.js';
import './js/guides/input.js';
import './js/guides/panel.js';
import './js/guides/props.js';
import { loadModels } from './js/models.js';
import { restoreWorkspace } from './js/images.js';
import { loadProjects } from './js/projects.js';
import './js/folders.js';
import './js/masks/state.js';
import './js/masks/surface.js';
import './js/masks/draw.js';
import { snapTarget } from './js/masks/snap.js';
import { screenOf } from './js/masks/pick.js';
import './js/masks/edit.js';
import './js/masks/save.js';
import './js/masks/bar.js';
import './js/masks/knife.js';
import './js/masks/cleanup.js';
import './js/masks/fill.js';
import './js/masks/mesh.js';
import './js/masks/relax.js';
import './js/masks/rings.js';
import './js/masks/symmetry.js';
import './js/masks/tools.js';
import './js/masks/select.js';
import './js/masks/input.js';
import './js/sculpt/input.js';
import './js/sculpt/ui.js';
import './js/sculpt/strand.js';
import './js/sculpt/remesh.js';
import './js/sculpt/parts.js';
import './js/clipboard.js';
import './js/sculpt/ball.js';
import './js/sculpt/threadedit.js';
import './js/sculpt/threadtool.js';
import './js/viewkeys.js';
import './js/focus.js';
import './js/layout.js';
import './js/rail.js';
import './js/object-studio.js';
import './js/masks/editstudio.js';
import './js/start/screen.js';
import './js/masks/keys.js';
import './js/masks/objmode.js';
import './js/masks/rows.js';
import { setMode } from './js/mode.js';
import { connect, refresh } from './js/state.js';
import { api, ui } from './js/core.js';

// Chisel opens on the editing (Full Mode, object mode) when Blender has its window, the agent waits. A mode this
// tab chose itself (e.g. Watch, so the agent works) stays when the page reloads.
async function startEditing() {
  let chosen = null;
  try { chosen = sessionStorage.getItem('chisel-mode'); } catch { /* storage blocked */ }
  if (chosen && chosen !== 'full') return;
  if (ui.state?.mode !== 'gui' || ui.state.locked) return;
  await api('/api/lock', { method: 'POST', body: JSON.stringify({ locked: true }) });
  setMode('full');
  await refresh();
}
import './js/controls.js';

window.chiselDebug = { setMode, mk, camera, controls, screenOf: (p) => screenOf(p), snapTarget: (x, y, ex) => snapTarget(x, y, ex) };  // for tests: the Full Mode panel without a locked Blender
tick();
refresh().then(startEditing).catch((e) => showError('Server nicht erreichbar: ' + e.message));
loadProjects().catch(() => {});
loadModels().catch(() => {});
connect();
restoreWorkspace();
