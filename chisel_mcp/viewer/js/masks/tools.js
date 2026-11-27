// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the tool strip on the left (like Blender's toolbar): one active tool, its options in the head bar on top.
// Tools 2-5 take the left button over; the full key map (Blender layout) is in keys.js.
import { mk } from '../scene.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { knifePreview } from './knife.js';
import { relaxCursor } from './relax.js';
import { ring, setRingMode } from './rings.js';

export const TOOLS = ['edit', 'rings', 'knife', 'relax', 'fill'];
mk.tool = 'edit';

export function setTool(id) {
  if (!TOOLS.includes(id)) return;
  if (mk.knife && id !== 'knife') { mk.knife = null; knifePreview(); }  // a half drawn cut line is dropped
  mk.tool = id;
  mk.pick = null;
  if ((id === 'rings') !== ring.on) setRingMode(id === 'rings');
  if (id !== 'relax') relaxCursor(null);
  document.querySelectorAll('#maskTools .mtool').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === id)));
  maskStatus('');
  updateMaskBar();
}

document.querySelectorAll('#maskTools .mtool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
