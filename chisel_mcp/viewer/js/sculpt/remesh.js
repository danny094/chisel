// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Remesh in Sculpt mode (like DynaMesh): what was sculpted goes to Blender, Blender makes an even net of the
// chosen resolution (holes closed first, details projected back: sculpt_remesh.py) and saves it as one step, then
// sculpting goes on on the new net. Key R. The undo list starts again; the step before is in the versions.
import { openRegion, hasProtection } from './region-preview.js';
import { clearRebuiltSelection } from './handoff.js';
import { bindVoxelPreview } from './voxel-preview.js';
import { $, api, isTyping } from '../core.js';
import { loadVersion } from '../scene.js';
import { changed, loadMesh, sm } from './mesh.js';
import { remember, sc, sculptStatus } from './state.js';

const fmt = (n) => n.toLocaleString(window.chiselLang === 'en' ? 'en' : 'de');

export async function remesh(preview = null) {
  if (!sm.mesh || sc.busy || sc.strandMode) return;
  if (!sm.draft && hasProtection()) return openRegion();
  if (sm.draft || sm.savedMasks?.parts[sm.obj]?.masks.length) {
    sculptStatus(window.chiselT('Saved Sculpt masks would be lost. Remove them first or use a separate mesh.'),true);
    return;
  }
  if (sm.mask?.bits.some(Boolean)) {
    sculptStatus(window.chiselLang === 'en'
      ? 'Remesh would discard the local mask. Clear it first.'
      : 'Neu vernetzen würde den lokalen Schutz löschen. Zuerst Schutz aufheben.', true);
    return;
  }
  sc.busy = true;
  sc.onChange?.();
  sculptStatus('Remesh in Blender …');
  try {
    const body = { object: sm.obj, revision: sm.revision, resolution: sc.resolution, details: sc.details };
    if (preview) Object.assign(body, preview);
    if (sc.dirty) body.changed = changed();
    const res = await api('/api/sculpt/remesh', { method: 'POST', body: JSON.stringify(body) });
    if (res.topologyReplaced) clearRebuiltSelection();
    loadVersion(res.version);
    await loadMesh(res.object);
    sc.undo = [];
    sc.joinRedo = null;
    sc.lost = false;
    sc.dirty = false;
    const holes = res.filled_faces ? ` · ${fmt(res.filled_faces)} Flächen in Löchern ergänzt` : '';
    if (res.strandWarning) sculptStatus(res.strandWarning, true);
    else sculptStatus(`Neu vernetzt: ${fmt(res.before)} → ${fmt(res.points)} Punkte${holes}`);
  } catch (err) {
    const en = window.chiselLang === 'en';
    let message = err.message;
    if (/20,000/.test(message)) message = en
      ? 'Remesh would exceed 20,000 Edit points. Lower the resolution or increase the voxel size.'
      : 'Remesh würde 20.000 Edit-Punkte überschreiten. Auflösung verringern oder Voxel vergrößern.';
    else if (!en) {
      if (/mix separate surfaces/.test(message)) message = 'Flächen nicht sicher zuordenbar. Kleinere Voxel wählen.';
      else if (/closed, consistently/.test(message)) message = 'Geschlossene, einheitlich ausgerichtete Körper ohne lose Geometrie erforderlich.';
      else if (/cannot preserve these groups/.test(message)) message = 'Gruppen, Materialien oder Schattierung lassen sich nicht sicher erhalten.';
      else message = window.chiselT(message);
    }
    sculptStatus(message, true);
  } finally {
    sc.busy = false;
    sc.onChange?.();
  }
}

bindVoxelPreview(remesh);
$('sculptRemesh').addEventListener('click', () => remesh());
$('sculptRes').addEventListener('input', (e) => { sc.resolution = Number(e.target.value); remember(); sc.onChange?.(); });
$('sculptDetails').addEventListener('change', (e) => { sc.details = e.target.checked; remember(); });

window.addEventListener('keydown', (e) => {
  if (!sc.on || !sm.mesh || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'r') return;
  if (isTyping(e.target)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  remesh();
}, true);
