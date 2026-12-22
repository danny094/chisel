// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { hooks } from '../core.js';
import { edgeKey } from './selectpath.js';
import { guarded } from './editguard.js';
import { isolateGroups } from './groupview.js';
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
  commitPolygon(m,key,plan);
}

export function commitPolygon(m,key,plan) {
  const {result,ids}=polygonResult(m,plan);
  const before=snapshot(m);
  if (key==='fill') {
    if (!canAppend(m,ids.flatMap(i=>result.faces[i]))) return;
    before.clipboardSelection=hooks.clipSelection(m);
    if (m.wires?.length) {
      const sides=new Set(plan.faces.flatMap(f=>f.map((v,i)=>edgeKey(v,f[(i+1)%f.length]))));
      result.wires=m.wires.filter(pair=>!sides.has(pair.join(',')));
    }
  }
  pushHistory(m,before);
  Object.assign(m,result);
  if (result.modifiers) trackMods(m);
  const vertexEdit=key==='dissolveVerts';
  if (!vertexEdit && key!=='fill' && key!=='bridge') Object.assign(m,{rigid:null,planes:[]});
  mk.pick=mk.hover=mk.pathPreview=null;
  mk.dirty.add(m.id);
  const mode=vertexEdit?'v':'f';
  if (mk.selMode!==mode) setSelMode(mode);
  if (key==='bridge' && m.isolation)
    isolateGroups(m,new Set([...m.isolation.groups,...plan.groups]));
  setElements(m,ids,ids[0] ?? null);
  setSelMode(mode);
  const queued=saveMask(m,{}, {topologyOnly:true});
  if (queued && !m.unsavedEdit && (key==='fill'||key==='bridge'))
    maskStatus(key==='fill'?'Rand gefüllt.':'Ränder überbrückt.');
  renderFolders();
}

const tr=(de,en)=>window.chiselLang==='en'?en:de;
export function canAppend(m,vertices) {
  if (m.topology_locked || m.boundSculpt || m.sculpt_attributes || m.unsavedEdit) {
    maskStatus(tr('Topologie durch Masken, Bindungen oder Attribute gesperrt.',
                  'Topology locked by masks, bindings or attributes.'),true);
    return false;
  }
  const protectedIds=guarded(m).points;
  if (m.isolation || vertices.some(i=>protectedIds.has(i))) {
    maskStatus(tr('Schutz prüfen und zuerst alles zeigen.','Check protection and show all first.'),true);
    return false;
  }
  return true;
}
