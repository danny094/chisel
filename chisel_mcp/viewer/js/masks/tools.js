// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the tool strip on the left (like Blender's toolbar): one active tool, its options in the head bar on top.
// The other tools take the left button over; the full key map (Blender layout) is in keys.js.
import { $ } from '../core.js';
import { mk } from '../scene.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { preparingMask } from './objmode.js';
import { knifePreview } from './knife.js';
import { relaxCursor } from './relax.js';
import { startInset } from './insetmodal.js';
import { ring, setRingMode } from './rings.js';

export const TOOLS = ['edit', 'rings', 'knife', 'relax', 'fill'];
mk.tool = 'edit';

export function setTool(id) {
  if (!TOOLS.includes(id)) return;
  if (mk.knife && id !== 'knife') { mk.knife = null; knifePreview(); }  // a half drawn cut line is dropped
  mk.tool = id;
  if (mk.pathPreview) {
    mk.pathPreview = null;
    if (mk.sel) mk.dirty.add(mk.sel);
  }
  mk.moveTool = false;  // the Move tool (movegizmo.js) is the Select tool plus its arrows
  mk.pick = null;
  if ((id === 'rings') !== ring.on) setRingMode(id === 'rings');
  if (id !== 'relax') relaxCursor(null);
  maskStatus('');
  updateMaskBar();
}

$('maskCreateTools').addEventListener('click', e => {
  const b = e.target.closest('button[data-create]');
  const c = mk.creating;
  if (!b || b.disabled || (!c && !preparingMask())) return;
  if (c && (c.saving || c.pts.length || c.rings?.length || mk.drag)) return;
  const rings = b.dataset.create === 'rings';
  if (c) c.rings = rings ? [] : null;
  setTool(rings ? 'rings' : 'edit');
});

document.querySelectorAll('#maskTools .mtool[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
$('maskTools').querySelector('[data-act="inset"]').addEventListener('click', () => { setTool('edit'); startInset(); });  // Inset Faces (I)
$('maskTools').querySelector('[data-act="move"]').addEventListener('click', () => {  // Move: arrows on the selection, like Blender
  setTool('edit');
  mk.moveTool = true;
  maskStatus('Verschieben: am Pfeil ziehen = entlang der Achse, am Kreis = frei. Klick wählt weiter aus.');
  updateMaskBar();
});
