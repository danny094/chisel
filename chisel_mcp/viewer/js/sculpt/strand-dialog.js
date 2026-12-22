// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { api, ui } from '../core.js';
import { scene, root, loadVersion } from '../scene.js';
import { sm, loadStrandMeshes, b64ToBuf } from './mesh.js';
import { sc, sculptStatus } from './state.js';
import { loadMasks } from '../masks/state.js';

const tr=(de,en)=>window.chiselLang==='en'?en:de;
function friendly(msg){
  if(window.chiselLang==='en')return msg;
  return ({
    'No safe solid contact. Check the strand and target.':'Kein sicherer Kontakt. Strang und Ziel prüfen.',
    'Missing or changed target.':'Ziel fehlt oder wurde geändert.',
    'Resolve protection, attributes or bindings first.':'Zuerst Schutz, Attribute und Bindungen prüfen.',
    'Choose a unique short name.':'Kurzen, eindeutigen Namen wählen.'
  })[msg]||window.chiselT(msg);
}
function showUnion(data,target,s){
  const hidden=[];
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(b64ToBuf(data.co)),3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(b64ToBuf(data.tris)),1));
  geometry.computeVertexNormals();
  const obj=new THREE.Mesh(geometry,new THREE.MeshMatcapMaterial({color:0xeac295}));
  obj.matrixAutoUpdate=false;
  obj.matrix.set(1,0,0,0,0,0,1,0,0,-1,0,0,0,0,0,1).multiply(new THREE.Matrix4().set(...data.matrix));
  const hide=o=>{if(o?.visible){o.visible=false;hidden.push(o);}};
  if(sm.obj===target)hide(sm.mesh);
  root?.traverse(o=>{if(o.isMesh && [target,s.name].includes(o.userData?.name||o.name))hide(o);});
  scene.add(obj);
  return ()=>{obj.removeFromParent();geometry.dispose();obj.material.dispose();hidden.forEach(o=>o.visible=true);};
}

export function strandDialog(s,action){
  if(sc.busy)return;
  const model=sm.catalog;
  const box=document.createElement('dialog');
  box.id='strandDialog';box.dataset.noi18nText='';
  box.innerHTML='<div class="scpop-title"></div><p></p><div class="scpop-foot"><button class="scchip"></button><button class="scchip primary"></button></div>';
  const [cancel,ok]=box.querySelectorAll('button');
  const title=box.firstChild,info=box.querySelector('p');
  const merge=action==='merge',rename=action==='rename';
  title.textContent=merge?tr('Teile zusammenführen','Merge parts'):rename?tr('Umbenennen','Rename'):tr('Strang löschen?','Delete strand?');
  info.textContent=s.name+(merge&&s.source?' → '+s.source:'');
  let input,signature,clear,working=false;
  if(merge&&s.free){
    input=document.createElement('select');
    input.add(new Option(tr('Ziel wählen …','Choose target …'),''));
    for(const part of model.parts)input.add(new Option(part.name,part.name));
    input.onchange=()=>ok.disabled=!input.value;
    ok.disabled=true;
  }else if(rename){
    input=document.createElement('input');input.value=s.name;input.maxLength=40;
  }
  if(input){input.className='scchip';info.after(input);}
  cancel.textContent=tr('Abbrechen','Cancel');
  ok.textContent=merge?tr('Vorschau','Preview'):rename?tr('Speichern','Save'):tr('Löschen','Delete');
  cancel.onclick=()=>box.close();
  box.oncancel=e=>{if(working)e.preventDefault();};
  box.onclose=()=>{clear?.();box.remove();sc.busy=false;sc.onChange?.();};
  function onEscape(e){
    if(e.key==='Escape' && box.open){
      e.preventDefault();e.stopImmediatePropagation();
      if(!working)box.close();
    }
  }
  window.addEventListener('keydown',onEscape,true);
  box.addEventListener('close',()=>window.removeEventListener('keydown',onEscape,true),{once:true});
  box.onkeydown=e=>e.stopPropagation();
  ok.onclick=async()=>{
    const object=s.source||input?.value;
    const uid=model.parts.find(p=>p.name===object)?.uid;
    const preview=merge&&!signature;
    if(working)return;
    working=ok.disabled=cancel.disabled=true;
    if(input)input.disabled=true;
    try{
      if(model.scope!==ui.state.reference_scope)throw Error('Project changed');
      const res=await api('/api/sculpt/catalog',{method:'POST',body:JSON.stringify({
        version:model.version,scope:model.scope,strand:s.id,strandUid:s.uid,
        name:input?.value,object,uid,signature,action:preview?'preview':action
      })});
      if(preview){
        clear=showUnion(res,object,s);
        signature=res.signature;
        title.textContent=tr('Vorschau','Preview');
        info.textContent=s.name+' → '+object+' · '+res.points+tr(' Punkte',' vertices');
        ok.textContent=tr('Zusammenführen','Merge');
        working=ok.disabled=cancel.disabled=false;
        return;
      }
      clear?.();clear=null;
      box.close();
      loadVersion(res.version);
      await loadStrandMeshes();
      if(merge){await loadMasks();await sm.reload(object);}
      sc.onChange?.();
    }catch(e){
      if(!box.open){sculptStatus(friendly(e.message),true);return;}
      clear?.();clear=null;
      title.textContent=tr('Vorgang angehalten','Operation stopped');
      info.textContent=friendly(e.message);
      ok.hidden=true;cancel.textContent=tr('Zurück','Back');
      working=cancel.disabled=false;
    }
  };
  sc.busy=true;sc.onChange?.();
  document.body.append(box);
  box.showModal();
}
