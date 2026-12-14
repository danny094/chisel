// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { mk } from '../scene.js';
import { renderFolders } from '../folders.js';
import { maskById } from './state.js';
import { snapshot, pushHistory } from './edit.js';
import { maskStatus, setSelMode } from './bar.js';
import { selectionFor, setElements } from './selection.js';
import { trackMods } from './modifiers.js';
import { saveMask } from './save.js';
import { polygonPlan, polygonResult } from './polygonplan.js';

export function runPolygon(key,options) {
  const m=maskById(mk.sel);
  if (!m || mk.drag || mk.modal || mk.creating || mk.joinPending?.has(m.id)) return;
  const plan=polygonPlan(key,m,selectionFor(m),options);
  if (!plan) return;
  const {result,ids}=polygonResult(m,plan);
  pushHistory(m,snapshot(m));
  Object.assign(m,result);
  if (result.modifiers) trackMods(m);
  const vertexEdit=key==='dissolveVerts';
  if (!vertexEdit && key!=='fill' && key!=='bridge') Object.assign(m,{rigid:null,planes:[]});
  mk.pick=mk.hover=mk.pathPreview=null;
  mk.dirty.add(m.id);
  const mode=vertexEdit?'v':'f';
  if (mk.selMode!==mode) setSelMode(mode);
  setElements(m,ids,ids[0] ?? null);
  setSelMode(mode);
  const queued=saveMask(m,{}, {topologyOnly:true});
  if (queued && !m.unsavedEdit && (key==='fill'||key==='bridge'))
    maskStatus(key==='fill'?'Rand gefüllt.':'Ränder überbrückt.');
  renderFolders();
}
