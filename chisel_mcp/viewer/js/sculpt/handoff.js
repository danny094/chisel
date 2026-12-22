// SPDX-License-Identifier: AGPL-3.0-or-later
// Keep the Edit selection separate from Sculpt brush/Parts state.
import { $, api, ui } from '../core.js';
import { mk } from '../scene.js';
import { awaitMaskSaves } from '../masks/save.js';
import { loadMasks, maskById } from '../masks/state.js';
import { selectMask, updateMaskBar, maskStatus } from '../masks/bar.js';
import { selectionFor, setElements } from '../masks/selection.js';
import { changingGeometry, freeMesh } from '../masks/workmode.js';
import { mirrorVisible, showMirror, mirrorFrame, setMirrorFrame } from '../masks/editmirror.js';
import { sm } from './mesh.js';
import { sc } from './state.js';

const tr = (de,en) => window.chiselLang === 'en' ? en : de;
const request = body => api('/api/sculpt/edit',{method:'POST',body:JSON.stringify(body)});
let context;
const version = m => m.changed || m.created;
const stamp = m => m.v.length+':'+m.faces.length+':'+version(m);
export function reason(error) {
  if (/shape keys/i.test(error.message)) return tr('Shape Keys vorhanden. Die Basis bleibt unverändert.', 'Shape keys present. The basis remains unchanged.');
  if (/20,000/.test(error.message) && sm.mesh)
    return tr('Edit bis 20.000 Punkte möglich. ','Edit supports up to 20,000 points. ') + sm.obj +
      tr(' hat ',' has ') + sm.count.toLocaleString(window.chiselLang==='en'?'en-US':'de-DE') + tr(' Punkte.',' points.');
  if (window.chiselLang==='en') return error.message;
  if (/Finish Edit/.test(error.message)) return 'Zuerst Modifier, Schutz oder Bindungen in Edit prüfen.';
  if (/20,000/.test(error.message)) return 'Edit unterstützt maximal 20.000 Punkte. Innenauflösung reduzieren.';
  return window.chiselT(error.message);
}

export async function borrow() {
  const m = maskById(mk.sel);
  if (!freeMesh(m)) return null;
  const project = ui.state.reference_scope;
  const check = () => {
    if (ui.mode !== 'full' || project !== ui.state.reference_scope || mk.sel!==m.id ||
        m!==maskById(m.id) || mk.pending || changingGeometry(mk) || m.unsavedEdit ||
        m.isolation || m.groupPreview || sc.on)
      throw Error(tr('Laufende Bearbeitung abschließen und alle Gruppen zeigen.','Finish the edit and show all groups first.'));
  };
  await awaitMaskSaves([m.id]);
  check();
  const data = await request({id:m.id,stamp:version(m)});
  check();
  if (data.editStamp!==stamp(m)) throw Error(tr('Netz geändert. Erneut öffnen.','Mesh changed. Reopen it.'));
  const s = selectionFor(m);
  context = {id:m.id,project,faces:JSON.stringify(m.faces),mirror:mirrorVisible(m),frame:mirrorFrame(m),
    selected:[...s?.selected || []],anchor:s?.anchor,loose:[...s?.loose || mk.selPts],
    mode:mk.selMode,tool:mk.tool,xray:mk.xray,proportional:mk.proportional};
  return data;
}

export function binding(data) {
  if (mk.sculptEditId) mk.dirty.add(mk.sculptEditId);
  mk.sculptEditId = data?.editId || null;
  if (mk.sculptEditId) mk.dirty.add(mk.sculptEditId);
  sm.editStamp = data?.editStamp;
  if (data?.editId && (context?.id!==data.editId || context.project!==ui.state.reference_scope)) {
    const m=maskById(data.editId);
    context={id:data.editId,project:ui.state.reference_scope,faces:JSON.stringify(m?.faces),
      selected:[],loose:[],mode:'f',tool:'edit',xray:false,proportional:false};
  }
  if (context && data?.editId === context.id) context.bound = data.editAttributes || data.savedMasks?.parts[data.object]?.masks.length>0;
}

export async function validateReturn() {
  const id = mk.sculptEditId;
  if (!id) return;
  const m = maskById(id);
  if (!m || stamp(m)!==sm.editStamp) await loadMasks();
  const current = maskById(id);
  if (!current || stamp(current)!==sm.editStamp || context?.project!==ui.state.reference_scope)
    throw Error(tr('Edit-Netz geändert. Erneut öffnen.','Edit mesh changed. Reopen it.'));
  const checked = await request({id,stamp:version(current),revision:sm.revision});
  context.bound = checked.bound;
}

export function resumeEdit() {
  const c = context;
  context = null;
  const m = maskById(c?.id);
  if (!m || c.project!==ui.state.reference_scope) return;
  selectMask(m.id);
  // Remember protection separately from selection and display state.
  m.boundSculpt = c.bound;
  m.boundFaces = JSON.stringify(m.faces);
  if (JSON.stringify(m.faces)===c.faces || c.remapped) {
    setElements(m,c.selected,c.anchor,c.loose);
    if (c.mirror) { setMirrorFrame(m,c.frame.id,c.frame.axis,c.frame); showMirror(m,true); }
  } else if (c.selected.length || c.loose.length) {
    maskStatus(tr('Die Topologie hat sich geändert. Auswahl prüfen.','Topology changed. Check the selection.'),true);
  }
  Object.assign(mk,{tool:c.tool,xray:c.xray,proportional:c.proportional});
  mk.dirty.add(m.id);
  updateMaskBar();
}

export async function decide(toEdit=false) {
  if (!sc.dirty) return 'discard';
  const dialog=$('scLeave');
  if (dialog.open) return 'cancel';
  $('scLeaveTitle').textContent=toEdit?tr('Zu Edit wechseln?','Switch to Edit?'):tr('Sculpt-Änderungen speichern?','Save Sculpt changes?');
  let detail=dialog.querySelector('p');
  if(!detail){detail=document.createElement('p');$('scLeaveTitle').after(detail);}
  detail.hidden=!toEdit;
  detail.textContent=sm.obj+tr(' enthält noch nicht übernommene Änderungen. Was soll mit dem letzten Sculpt-Stand passieren?', ' has unsaved Sculpt changes. What should happen to them?');
  for (const b of dialog.querySelectorAll('button')) b.textContent={
    cancel:tr('Abbrechen','Cancel'),discard:tr('Verwerfen','Discard'),save:toEdit?tr('Übernehmen','Apply'):tr('Speichern','Save')
  }[b.value];
  dialog.returnValue='cancel';
  dialog.showModal();
  return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue),{once:true}));
}

export function clearRebuiltSelection() {
  if (context && mk.sculptEditId===context.id)
    Object.assign(context,{selected:[],loose:[],anchor:null,remapped:false,faces:null});
}

export function remapSelection(map) {
  const c = context;
  if (!c || mk.sculptEditId!==c.id) return;
  const edges=new Set(map.edges.map(e=>e.join(',')));
  const vertex=i=>map.verts[i];
  const element=i=>{
    if (i==null) return null;
    if (c.mode==='v') return vertex(i);
    if (c.mode==='f') return map.faces[i];
    const edge=i.split(',').map(vertex).sort((a,b)=>a-b).join(',');
    return edges.has(edge) ? edge : -1;
  };
  const kept=i=>i!=null && i!==-1;
  const selected=c.selected.map(element).filter(kept),loose=c.loose.map(vertex).filter(kept);
  const anchor=element(c.anchor);
  return {lost:selected.length<c.selected.length || loose.length<c.loose.length,
    commit(){Object.assign(c,{selected,loose,anchor:kept(anchor)?anchor:null,remapped:true});}};
}
