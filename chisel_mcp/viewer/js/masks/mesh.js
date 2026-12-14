// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, fmtNum } from '../core.js';
import { maskStatus } from './bar.js';
import { maskById } from './state.js';
import { mk } from '../scene.js';
import { awaitMaskSaves } from './save.js';

// ---- a mesh from the mask, in Blender: subdivided onto the form (server tool mask_densify)
$('meshRun').addEventListener('click', async () => {
  const m = maskById(mk.sel);
  if (!m || mk.modal || mk.drag) return;
  const mm = parseFloat($('meshEdge').value);
  $('meshRun').disabled = true;
  maskStatus('Netz wird in Blender erzeugt …');
  try {
    await awaitMaskSaves([m.id]);  // only an acknowledged revision can be used
    const r = await api(`/api/masks/${m.id}/densify`, { method: 'POST', body: JSON.stringify(mm > 0 ? { edge_mm: mm } : {}) });
    if (m.grouped && m.space) {
      maskStatus('Blender-Netz erzeugt.');
      return;
    }
    maskStatus(`„${r.object}“ in Blender (Sammlung „Chisel Netze“): ${fmtNum(r.faces)} Flächen, davon ${fmtNum(r.quads)} Vierecke, `
      + `Kante Ø ${String(r.edge_mm_mean).replace('.', window.chiselLang === 'en' ? '.' : ',')} mm, höchstens ${String(r.off_surface_mm_max).replace('.', window.chiselLang === 'en' ? '.' : ',')} mm neben der Form. `
      + 'Im Viewer erscheint es nach „Fertig“.');
  } catch (err) { maskStatus(err.message, true); }
  finally { $('meshRun').disabled = false; }
});
