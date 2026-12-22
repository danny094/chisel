// SPDX-License-Identifier: AGPL-3.0-or-later
import { $,api,hooks,ui,showError } from '../core.js';
import { partMenu } from '../masks/rows.js';
import { clearPart } from '../masks/sculptobject.js';
import { root,mk,loadVersion } from '../scene.js';
import { loadFolders,renderFolders,ICON_MESH } from '../folders.js';
import { selectMask } from '../masks/bar.js';
import { loadMasks } from '../masks/state.js';
import { changingGeometry } from '../masks/workmode.js';
import { sm,loadStrandMeshes } from './mesh.js';
import { reason } from './handoff.js';

export async function editPart(name,action,revision) {
  const scope=ui.state.reference_scope;
  const uid=sm.catalog?.parts.find(p=>p.name===name)?.uid;
  const row=await api('/api/sculpt/catalog',{method:'POST',body:JSON.stringify({object:name,uid,scope,revision,action})});
  if(scope!==ui.state.reference_scope)throw Error('Project changed');
  if(action==='edit'){
    await loadStrandMeshes();
    await loadFolders();
    await loadMasks();
    hideSource();
  }
  return row;
}
function hideSource(){
  if(ui.mode!=='full')return;
  const oldNames=new Set(mk.list.filter(m=>m.source_signature&&m.source_version===ui.viewing).map(m=>m.source_signature[0]));
  if(oldNames.size) root?.traverse(o=>{if(o.isMesh&&oldNames.has(o.userData.name||o.name))o.visible=false;});
}
(hooks.modelLoaded ||= []).push(async()=>{
  if(ui.mode!=='full')return;
  try{await loadStrandMeshes();hideSource();renderFolders();}catch{sm.catalog=null;}
});
hooks.editNativePart=name=>Array.from(document.querySelectorAll('[data-native-part]')).find(b=>b.dataset.nativePart===name)?.click();
// Native rows have no Edit record until explicitly opened. Keep lifecycle
// commands on the Blender object and use the same version and uid checks.
async function partAction(p,action) {
  const {scope,version,parts}=sm.catalog;
  if (mk.pending || mk.objModal || changingGeometry(mk) || scope!==ui.state.reference_scope || !parts.includes(p)) return;
  const en=window.chiselLang==='en', object=p.name;
  try {
    let res;
    if(action==='renamePart') {
      const name=prompt(en?'Rename …':'Umbenennen …',object)?.trim();
      if(!name||name===object)return;
      res=await api('/api/sculpt/catalog',{method:'POST',body:JSON.stringify({object,name,scope,version,uid:p.uid,action})});
    } else {
      const mesh=await api('/api/sculpt/mesh?object='+encodeURIComponent(object));
      const names=mesh.savedMasks?.parts[object]?.masks.map(m=>m.name)||[];
      const detail=names.length?(en?' · Masks: ':' · Masken: ')+names.join(', '):'';
      if (!confirm(object+detail+(en?' · Delete? Restore via Versions.':' löschen? Über Versionen wiederherstellbar.')))return;
      res=await api('/api/sculpt/delete',{method:'POST',body:JSON.stringify({objects:[object],scope,version,expected:{[object]:p.uid}})});
    }
    if(scope!==ui.state.reference_scope)return;
    if(mk.nativePart?.info.object===object)clearPart();
    await loadVersion(res.version);
  } catch(err){showError(reason(err));}
}
hooks.appendSculptParts=box=>{
  const valid=sm.catalog && sm.catalog.scope===ui.state?.reference_scope && ui.mode==='full' && document.body.dataset.meshMode!=='retopo';
  const parts=valid?sm.catalog.parts:[];
  const hide=valid && parts.length>0 && parts.every(p=>p.native||p.id);
  for(const el of [$('mainRow'),$('mainLook'),$('mainOpacity').closest('label')])el.hidden=hide;
  if(!valid)return;
  hideSource();
  for(const p of parts.filter(p=>p.native)){
    const row=document.createElement('div');
    row.tabIndex=0;row.setAttribute('role','treeitem');
    row.className='lrow mask'; row.dataset.nativePart=p.name;
    row.innerHTML=ICON_MESH;
    const name=document.createElement('span');name.className='name';name.textContent=p.name;name.dataset.noi18nText='';row.append(name);
    row.onclick=async()=>{
      if(row.disabled||mk.pending||mk.objModal||changingGeometry(mk))return;
      row.disabled=true;
      try{
        const mesh=await api('/api/sculpt/mesh?object='+encodeURIComponent(p.name));
        if(mk.pending||changingGeometry(mk)||sm.catalog?.scope!==ui.state.reference_scope)return;
        const data=await editPart(p.name,'edit',mesh.revision);
        clearPart();
        selectMask(data.id);
      }catch(err){showError(reason(err));}finally{row.disabled=false;}
    };
    row.onkeydown=e=>{
      if(e.target===row && (e.key==='Enter'||e.key===' ')){e.preventDefault();row.click();}
    };
    const en=window.chiselLang==='en';
    partMenu(row,p.name,[
      ['Edit',()=>row.click()],
      [en?'Rename …':'Umbenennen …',()=>partAction(p,'renamePart')],
      [en?'Delete …':'Löschen …',()=>partAction(p,'delete')]
    ]);
    box.append(row);
  }
};
