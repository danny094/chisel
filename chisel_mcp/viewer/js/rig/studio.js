// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { Vector3 } from 'three';
import { $, hooks, ui } from '../core.js';
import { mk } from '../scene.js';
import { snapView } from '../gizmo.js';
import { changingGeometry } from '../masks/workmode.js';
import { start, evaluate, dirty, history, tr, kinds, xyz } from './model.js';
import { draw, mount, unmount } from './view.js';
import { drawPanel } from './panel.js';
import { bindInput, setAngle } from './input.js';

let current=null, entering=false;
const render=()=>{if(current)drawPanel(current);};
const front=()=>snapView(new Vector3(0,0,1));
function toggle(on) {
  mk.rigging=on;
  document.body.classList.toggle('rig-studio',on);
  const nav=$('objectModeNav');
  nav.firstElementChild.setAttribute('aria-pressed',String(!on));
  nav.querySelector('[data-rig]').setAttribute('aria-pressed',String(on));
  if(on)mount();else unmount();
}
function reset() {
  if(!current) return;
  current.closed=true;
  current=null;
  toggle(false);
}
function leave() {
  if(!current)return true;
  if(current.binding||current.busy || (dirty(current) && !confirm(tr('Ungespeicherte Rig-Änderungen verwerfen?','Discard unsaved rig edits?')))) return false;
  reset();return true;
}
async function request(s,...args) {
  const result=evaluate(s,...args);
  render();
  const ok=await result;
  if(current===s)render();
  return ok;
}
async function enter() {
  if(current||entering||changingGeometry(mk)||ui.mode!=='full')return;
  entering=true;
  const s=start();
  try{
    await hooks.chooseWay('object');
    if(mk.sculpting||mk.sel||ui.mode!=='full'||ui.state.reference_scope!==s.scope)return;
    current=s;toggle(true);
    if(await request(s,'load')) front();
    else if(current===s){s.failed=true;render();}
  } finally {entering=false;}
}
const preview=(nodes,id,goal)=>request(current,'preview',nodes,id,goal);
const startAction=bindInput(()=>current?.failed?null:current,render,preview,command);

function command(id) {
  const s=current;
  if(!s||s.busy) return;
  if(id==='bind'&&!s.bound&&!s.binding&&!dirty(s)){
    s.binding={nodes:s.nodes,positions:s.positions,frames:s.frames,pose:s.pose,simple:s.simple,selected:s.selected,undo:s.undo,redo:s.redo};
    s.pose=true;s.simple=false;s.undo=[];s.redo=[];s.fixes=[];s.spot=null;s.selected=null;
    request(s,'preview').then(ok=>{if(!ok&&s.binding){Object.assign(s,s.binding);s.binding=null;render();}});
    return;
  }
  if(id==='abort'&&s.binding){
    Object.assign(s,s.binding,{skin:null,stamp:null,binding:null,fixes:[],spot:null,live:null,action:null,drag:null,message:tr('Vorschau verworfen','Preview discarded')});
    render();return;
  }
  if(id.startsWith('spot-') && s.binding){s.spot=Number(id.slice(5));render();return;}
  if(id==='heal'&&s.binding&&s.skin?.gaps[s.spot]){
    const prev=s.fixes;
    s.fixes=[...prev,s.skin.gaps[s.spot].slice(0,2)];
    request(s,'preview').then(ok=>{if(!ok)s.fixes=prev;render();});
    return;
  }
  if(id==='leave'){leave();return;}
  if(s.failed||((s.action||s.drag)&&id!=='abort'))return;
  if(id==='attach'||id==='size'){startAction(id);return;}
  if(s.action||s.drag) return;
  s.message='';s.menu=null;s.tool=null;s.ghost=null;
  if(id==='front')front();
  if((s.binding||s.bound)&&['undo','redo','build','attach','size'].includes(id))return;
  if(id==='undo'||id==='redo') history(s,id==='undo');
  if(id==='build'||id==='pose')s.pose=id==='pose';
  if(id==='simple'||id==='detail')s.simple=id==='simple';
  if(id in kinds() && !s.pose)s.tool=id;
  if(id==='save'){request(s,'save');return;}
  if(id==='reset'){preview(s.nodes.map(n=>({...n,angles:[0,0,0]})),s.selected);return;}
  render();
}

window.addEventListener('click',e=>{
  if(e.target.closest('[data-rig]')){enter();return;}
  if(!current)return;
  if(e.target.closest('#objectModeNav,#modes,#startOpen,[data-ws]')&&!leave()){
    e.preventDefault();e.stopImmediatePropagation();return;
  }
  const b=e.target.closest('[data-rig-action]');
  if(b) command(b.dataset.rigAction);
},true);

function fieldEdit(el) {
  const s=current, key=el.dataset.field;
  if(!s||!key||s.busy||s.failed)return;
  s.range=null;
  const value=el.type==='number'?el.valueAsNumber:el.value;
  if(s.action||s.drag||value===''||Number.isNaN(value)){render();return;}
  if(key==='depth'){s.depth=value/1000;render();return;}
  const nodes=structuredClone(s.nodes), n=nodes.find(n=>n.id===s.selected);
  if(!n)return;
  if(xyz.includes(key)) setAngle(n,key,value);
  else n[key]=value;
  preview(nodes,n.id);
}
document.addEventListener('change',e=>{if(e.target.closest('.rig-ui'))fieldEdit(e.target);});
document.addEventListener('input',e=>{
  const key=e.target.dataset.field, v=e.target.valueAsNumber;
  if(current && ['min','max'].includes(key)&&Number.isFinite(v)&&Math.abs(v)<=180)
    current.range={[key]:v};
});
document.addEventListener('keydown',e=>{
  if(!current||!e.target.closest('.rig-ui [data-field]'))return;
  if(e.key==='Enter'&&e.target.tagName==='INPUT')e.target.blur();
  if(e.key==='Escape'){current.range=null;render();}
});
window.addEventListener('beforeunload',e=>{
  if(current&&dirty(current)){e.preventDefault();e.returnValue='';}
});
hooks.drawRig=()=>{if(current)draw(current.live?{...current,...current.live}:current);};
hooks.resetRig=reset;
(hooks.mode ||= []).push(mode=>{if(mode!=='full')reset();});
