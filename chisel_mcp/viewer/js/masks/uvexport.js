// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- "UV exportieren" (UV view): Blender writes the masks with their UVs, one material per mask in its colour and
// an "ID" colour attribute (glb / obj / fbx), plus the UV layout as a picture, to the project's exports folder
// (mask_uv.py); the footer then offers each file as a download, for painting the texture somewhere else.
import { $, api, ui, withToken } from '../core.js';

$('uvExport').addEventListener('click', async () => {
  if ($('uvPane').hidden || $('uvToggle').disabled) return;
  const box = $('uvInfo'), button = $('uvExport'), project = ui.state?.project;
  button.disabled = true;
  box.textContent = 'Exportiere …';
  try {
    const r = await api('/api/masks/uv/export', { method: 'POST', body: JSON.stringify({ format: $('uvFormat').value }) });
    if ($('uvPane').hidden || project !== ui.state?.project) return;
    box.textContent = '';
    const lead = document.createElement('span');
    lead.textContent = 'Exportiert: ';
    box.append(lead);
    for (const f of r.files || []) {
      const a = document.createElement('a');
      a.href = withToken('/api/exports/' + encodeURIComponent(f));
      a.download = f;
      a.textContent = f;
      box.append(a);
    }
  } catch (err) {
    if (!$('uvPane').hidden && project === ui.state?.project) box.textContent = 'Export fehlgeschlagen: ' + err.message;
  } finally {
    button.disabled = false;
  }
});
