// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Remesh in Sculpt mode (like DynaMesh): what was sculpted goes to Blender, Blender makes an even net of the
// chosen resolution (holes closed first, details projected back: sculpt_remesh.py) and saves it as one step, then
// sculpting goes on on the new net. Key R. The undo list starts again; the step before is in the versions.
import { $, api, isTyping } from '../core.js';
import { loadVersion } from '../scene.js';
import { changed, loadMesh, sm } from './mesh.js';
import { remember, sc, sculptStatus } from './state.js';

const fmt = (n) => n.toLocaleString(window.chiselLang === 'en' ? 'en' : 'de');

export async function remesh() {
  if (!sm.mesh || sc.busy || sc.strandMode) return;
  sc.busy = true;
  sc.onChange?.();
  sculptStatus('Remesh in Blender …');
  try {
    const body = { object: sm.obj, resolution: sc.resolution, details: sc.details };
    if (sc.dirty) body.changed = changed();
    const res = await api('/api/sculpt/remesh', { method: 'POST', body: JSON.stringify(body) });
    loadVersion(res.version);
    await loadMesh(res.object);
    sc.undo = [];
    sc.lost = false;
    sc.dirty = false;
    const holes = res.filled_faces ? ` · ${fmt(res.filled_faces)} Flächen in Löchern ergänzt` : '';
    if (res.strandWarning) sculptStatus(res.strandWarning, true);
    else sculptStatus(`Neu vernetzt: ${fmt(res.before)} → ${fmt(res.points)} Punkte${holes}`);
  } catch (err) {
    sculptStatus(err.message, true);
  } finally {
    sc.busy = false;
    sc.onChange?.();
  }
}

$('sculptRemesh').addEventListener('click', remesh);
$('sculptRes').addEventListener('input', (e) => { sc.resolution = Number(e.target.value); remember(); sc.onChange?.(); });
$('sculptDetails').addEventListener('change', (e) => { sc.details = e.target.checked; remember(); });

window.addEventListener('keydown', (e) => {
  if (!sc.on || !sm.mesh || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'r') return;
  if (isTyping(e.target)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  remesh();
}, true);
