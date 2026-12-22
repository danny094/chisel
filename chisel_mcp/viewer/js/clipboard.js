// SPDX-License-Identifier: AGPL-3.0-or-later
// Geometry never enters the OS clipboard. The key addresses a private project snapshot.
import { api, hooks, isTyping, ui } from './core.js';
import { mk, root, loadVersion } from './scene.js';
import { renderFolders } from './folders.js';
import { maskStatus, setSelMode, updateMaskBar } from './masks/bar.js';
import { maskById, loadMasks, fromServer } from './masks/state.js';
import { changingGeometry, freeMesh } from './masks/workmode.js';
import { awaitMaskSaves } from './masks/save.js';
import { pushHistory, snapshot } from './masks/edit.js';
import { selectionFor, setElements } from './masks/selection.js';
import { objectMode, setObjSel } from './masks/objmode.js';
import { remember as rememberObject } from './masks/objxform.js';
import { selectClipboardPart } from './masks/sculptobject.js';
import { sc, sculptStatus } from './sculpt/state.js';
import { sm, loadStrandMeshes } from './sculpt/mesh.js';
import { renderParts, paintMarks } from './sculpt/parts.js';
import { reason } from './sculpt/handoff.js';

const tr = (de,en) => window.chiselLang === 'en' ? en : de;
const messages = {
  'clip-empty':['Zwischenablage leer. Erst in Chisel kopieren.', 'Clipboard empty. Copy in Chisel first.'],
  'clip-none':['Erst etwas auswählen.', 'Select something first.'],
  'clip-target':['Zum Einfügen das ursprüngliche Edit-Objekt wählen.', 'Paste into the original Edit object.'],
  'clip-data':['Einfügen nicht sicher. UVs, Masken oder gebundene Daten prüfen.', 'Cannot safely paste. Check UVs, masks or bound data.'],
  'clip-bound':['Bindung oder Shape Keys verhindern die Kopie.', 'Bindings or shape keys prevent copying.'],
  'clip-busy':['Bearbeitung zuerst bestätigen oder verwerfen.', 'Finish or discard the current edit first.'],
};
const status = (text, error=false) => (sc.on ? sculptStatus : maskStatus)(text,error);
const scope = () => ui.state?.reference_scope;
const ref = m => ({id:m.id, stamp:m.changed || m.created});
const modeNow = () => ui.mode!=='full' || mk.rigging ? null : sc.on ? 'sculpt'
  : freeMesh(maskById(mk.sel)) ? 'edit' : objectMode() ? 'object' : null;
const check = (ok, code='clip-busy') => { if (!ok) throw Error(code); };
let clip, busy = false;
function ready(mode) {
  check(!busy && mode===modeNow() && !changingGeometry(mk) && !mk.partSaving &&
    !mk.creating && !mk.pending && !sc.busy && !hooks.sculptStrokeActive?.() &&
    !(sc.on && (sc.dirty || sc.strandMode || sm.draft || sm.freePlane || sm.chosenStrand || sc.remeshPreview)));
}
function request(mode,action,data) {
  return api('/api/sculpt/clipboard',{method:'POST',body:JSON.stringify({
    mode,action,...data,scope:scope(),version:ui.viewing || ui.state.active,
  })});
}
function selection(m) {
  const s=selectionFor(m);
  return {kind:mk.selMode,indices:[...(s?.selected || (mk.selMode==='v'?mk.selPts:[]))],
    loose:[...(s?.loose||[])],anchor:s?.anchor};
}
function restoreSelection(m,s) {
  mk.selPts.clear();
  setSelMode(s.kind);
  setElements(m,s.indices,s.anchor,new Set(s.loose));
  mk.dirty.add(m.id);
  mk.visDirty=true;
  mk.pick=null;
  updateMaskBar();
}
hooks.clipSelection=selection;
hooks.restoreClipSelection=(m,s)=>{
  restoreSelection(m,s);
  status(tr('Auswahl wiederhergestellt.','Selection restored.'));
};

function copyData(mode,m) {
  if (mode==='sculpt') {
    check(sm.mesh && sm.obj,'clip-none');
    return {refs:[{name:sm.obj}],revision:sm.revision};
  }
  if (mode==='object') {
    const p=mk.nativePart?.info;
    const refs=p ? [{name:p.object,uid:p.uid}] : [...mk.objSel].map(id=>ref(maskById(id)));
    check(refs.length,'clip-none');
    return {refs};
  }
  const s=selection(m);
  if (s.kind==='v') s.indices=[...mk.selPts];
  check(s.indices.length,'clip-none');
  check(s.kind==='v' || !s.loose.length,'clip-data');
  return {target:ref(m),kind:s.kind,indices:s.indices};
}

async function editPaste(m) {
  const prior={...snapshot(m),clipboardSelection:selection(m)};
  const nv=m.v.length, nf=m.faces.length;
  mk.pending++;
  try {
    const {row}=await request('edit','paste',{target:ref(m),key:clip.key});
    Object.assign(m,fromServer(row));
    pushHistory(m,prior);
    const face=m.faces.length>nf;
    const edges=(m.wires||[]).filter(([a,b])=>a>=nv && b>=nv).map(e=>e.join(','));
    const indices=edges.length?edges:Array.from({length:face?m.faces.length-nf:m.v.length-nv},(_,i)=>i+(face?nf:nv));
    restoreSelection(m,{kind:edges.length?'e':face?'f':'v',indices});
    renderFolders();
    status(tr('Eingefügt und ausgewählt','Pasted and selected')+' · '+indices.length+' '+
      (edges.length ? (edges.length===1?tr('Kante','edge'):tr('Kanten','edges'))
            : face ? (indices.length===1?tr('Fläche','face'):tr('Flächen','faces'))
            : (indices.length===1?tr('Punkt','vertex'):tr('Punkte','vertices'))));
  } finally {
    mk.pending--;
    if (!mk.pending && mk.reload) { mk.reload=false; await loadMasks(); }
  }
}

function previous(mode) {
  if (mode==='sculpt') return {name:sm.obj,stack:sc.undo};
  return {name:mk.nativePart?.info.object,ids:[...mk.objSel],active:mk.active};
}
async function show(mode,version,chosen) {
  ui.state.active=version;
  if (root?.userData.chiselStep!==version) {
    await new Promise((resolve,reject)=>{
      const done=()=>{clearTimeout(timer);const i=hooks.modelLoaded.indexOf(loaded);if(i>=0)hooks.modelLoaded.splice(i,1);};
      const timer=setTimeout(()=>{done();reject(Error('Reload the saved version.'));},15000);
      function loaded(){ if(root?.userData.chiselStep===version){done();resolve();} }
      hooks.modelLoaded.push(loaded);
      loadVersion(version);
    });
  }
  await loadMasks();
  await loadStrandMeshes();
  if (mode==='sculpt') {
    sc.marked.clear();
    await sm.reload(chosen.name);
    sc.undo=chosen.stack;
    paintMarks();
    renderParts();
    sc.onChange?.();
  } else {
    setObjSel(chosen.ids,chosen.active);
    if (chosen.name) await selectClipboardPart(chosen.name,updateMaskBar);
  }
}
async function paste(mode) {
  check(clip && clip.scope===scope(),'clip-empty');
  if (clip.mode!==mode) {
    const name={sculpt:'Sculpt',edit:'Edit',object:tr('Objekt','Object')}[clip.mode];
    throw Error(tr('Diese Kopie gehört zum Modus ','Paste this selection in ')+name+'.');
  }
  if(mode==='edit') {
    const m=maskById(mk.sel);
    check(!m.isolation,'clip-data');
    return editPaste(m);
  }
  const prev=previous(mode);
  const result=await request(mode,'paste',{key:clip.key});
  const step={kind:'clipboard',scope:scope(),mode,key:result.undo,prev,maskOnly:true};
  const items=result.items, ids=items.map(r=>r.id).filter(Boolean);
  if(mode==='object') rememberObject(step);
  await show(mode,result.version,{ids,name:mode==='sculpt'||!ids.length?items[0].name:null,stack:[step]});
  status(items.length+' '+tr('eingefügt · Kopie ausgewählt','pasted · Copy selected'));
}
async function operate(mode,action,step) {
  let acquired=false;
  try {
    ready(mode);
    await awaitMaskSaves();
    ready(mode);
    acquired=busy=true;
    if(mode==='sculpt') sc.busy=true;
    const start=scope();
    if(action==='copy') {
      const data=copyData(mode,maskById(mk.sel));
      const result=await request(mode,action,data);
      check(scope()===start);
      clip={mode,scope:start,key:result.key};
      status(tr('In Chisel kopiert.','Copied in Chisel.'));
    } else if (action==='undo') {
      check(step.scope===start);
      const result=await request(mode,action,{key:step.key});
      if(mode==='object') mk.objUndo.pop();
      await show(mode,result.version,step.prev);
      status(tr('Einfügen rückgängig gemacht.','Paste undone.'));
    } else await paste(mode);
  } catch(err) {
    if (action==='copy' && acquired) clip=null;
    const msg=messages[err.message];
    status(msg?tr(...msg):reason(err),true);
  } finally {
    if (acquired) {
      busy=false;
      if(mode==='sculpt'){sc.busy=false;sc.onChange?.();}
    }
  }
}
hooks.undoPaste=step=>operate(step.mode,'undo',step);
const typing=t=>isTyping(t)||t?.isContentEditable||t?.closest?.('dialog[open],[role="dialog"],#refForm');
window.addEventListener('keydown',e=>{
  if (typing(e.target)||typing(document.activeElement)||e.isComposing) return;
  if (busy) {e.preventDefault(); e.stopImmediatePropagation();return;}
  if (!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey||e.defaultPrevented) return;
  const key=e.key.toLowerCase(), mode=modeNow();
  if (!mode||!['c','v'].includes(key)||document.querySelector('dialog[open]')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if(e.repeat)return;
  if (clip?.scope!==scope()) clip=null;
  operate(mode,key==='c'?'copy':'paste');
},true);
window.addEventListener('pointerdown',e=>{
  if (busy) {e.preventDefault();e.stopImmediatePropagation();}
},true);
