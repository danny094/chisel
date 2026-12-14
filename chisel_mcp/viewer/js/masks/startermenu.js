// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, hooks } from '../core.js';
import { loadFolders } from '../folders.js';
import { fold, framePoints, maskGroup, mk } from '../scene.js';
import { maskStatus, selectMask, setSelMode, updateMaskBar } from './bar.js';
import { fromServer, maskById } from './state.js';
import { setTool } from './tools.js';
import { starters } from './startershapes.js';

// All starters share the cube's folder, origin, persistence and framing path.
async function createShape(shape, subdivide) {
  try {
    const geometry = shape.make(subdivide);
    const origin = geometry.verts[0].map((_, axis) => {
      const values = geometry.verts.map(point => point[axis]);
      return (Math.min(...values) + Math.max(...values)) / 2;
    });
    const names = new Set(fold.list.filter(f => f.parent == null).map(f => f.name.toLowerCase()));
    let name = 'Polygon';
    for (let n = 2; names.has(name.toLowerCase()); n++) name = 'Polygon ' + n;
    const folder = await api('/api/folders', {method:'POST',body:JSON.stringify({name,origin})});
    const label = window.chiselT(shape.label);
    const result = await api('/api/masks',{method:'POST',body:JSON.stringify({
      ...geometry,folder:folder.id,name:label,color:'#858687',
    })});
    if (!maskById(result.id)) mk.list.push(fromServer(result));
    fold.sel = folder.id;
    fold.hidden = false;
    await loadFolders();
    maskGroup.visible = true;
    $('empty').hidden = true;
    $('editGroupColors').checked = mk.groupColors = true;
    setTool('edit');
    selectMask(result.id);
    setSelMode('f');
    framePoints(maskById(result.id).v);
    hooks.fullNote?.();
    if (result.blender_warning) maskStatus(result.blender_warning,true);
  } catch (err) { maskStatus(err.message,true); }
}

export function installStarters(toggle, panel, close) {
  const subdivide = $('editSubdivide');
  subdivide.checked = false;
  let pending = false;
  panel.addEventListener('click', async event => {
    const shape = starters.get(event.target.closest('button')?.dataset.shape);
    if (panel.hidden || toggle.disabled || pending || !shape) return;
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
