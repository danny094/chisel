// SPDX-License-Identifier: AGPL-3.0-or-later
import { $, ui, hooks } from '../core.js';
import { grid, mk, vp } from '../scene.js';
import { draftProjection, isOrtho } from '../viewortho.js';
import { aids, draftView } from './rulerstate.js';
import { coord, mmPerUnit, numberText, pixel } from './rulermath.js';
import { paintDraft } from './rulerpaint.js';

const canvas=$('draftScale'), layer=$('draftLayer'), pitch=$('gridPitch');
const units=$('rulerUnit'), en=window.chiselLang==='en';
const top=$('rulerTop'),left=$('rulerLeft');
const sets=new Map();
let scope,drag,revision=0,previous='',key='',bars='';
const invalidate=()=>{revision++};
const reflect=()=>{pitch.value=numberText(aids.pitch,aids.unit,en);$('pitchUnit').textContent=aids.unit};
for(const [id,flag] of Object.entries({showGrid:'grid',showRulers:'rulers',gridSnap:'gridSnap',rulerSnap:'guideSnap'})){
  const el=$(id);el.checked=aids[flag];
  el.onchange=()=>{aids[flag]=el.checked;invalidate();el.blur()};
}
units.value=aids.unit;
units.onchange=()=>{aids.unit=units.value;reflect();invalidate();units.blur()};
reflect();
pitch.onchange=()=>{
  const value=pitch.value.trim().replace(',','.');
  const mm=Number(value)*mmPerUnit[aids.unit];
  if(/^\d*\.?\d+$/.test(value)&&mm>=.1&&mm<=1000000){
    aids.pitch=mm;pitch.setCustomValidity('');reflect();invalidate();
  }else{
    pitch.setCustomValidity(window.chiselT('Rasterschritt von 0,1 mm bis 1.000 m eingeben.'));
    pitch.reportValidity();reflect();
  }
};
pitch.oninput=()=>pitch.setCustomValidity('');
pitch.onkeydown=e=>{
  if(e.key==='Enter'){e.preventDefault();pitch.blur()}
  if(e.key==='Escape'){reflect();pitch.blur()}
};
const stage=()=>document.body.dataset.meshMode==='edit';
const snapButton=$('draftSnapToggle');
function release(){
  if(!drag)return;
  const {node,pointer}=drag;
  drag=null;draftView.dragging=false;
  if(node.hasPointerCapture(pointer))node.releasePointerCapture(pointer);
  invalidate();
}
function locate(ev){
  const b=canvas.getBoundingClientRect();
  return {x:ev.clientX-b.left,y:ev.clientY-b.top};
}
function updateDrag(ev){
  if(!drag||drag.pointer!==ev.pointerId)return;
  const {axis}=drag,{x,y}=locate(ev);
  drag.mm=Math.round(coord(axis,axis.vertical?y:x)*10)/10;
  invalidate();
}
function installHandle(node,side,index=-1){
  node.onpointerdown=e=>{
    if(e.button!==0||drag||mk.modal||mk.drag||mk.knife||!draftView.axes||!aids.rulers)return;
    e.preventDefault();e.stopPropagation();
    const axis=draftView.axes[side];
    node.setPointerCapture(e.pointerId);
    drag={axis,node,index,pointer:e.pointerId,mm:axis.lines[index]??0};
    draftView.dragging=true;updateDrag(e);
  };
  node.onpointermove=updateDrag;
  node.onpointerup=e=>{
    if(!drag||drag.pointer!==e.pointerId)return;
    updateDrag(e);
    const {axis,index,mm}=drag,{x,y}=locate(e);
    const [u,v]=draftView.axes;
    const outside=x<0||x>=u.hi||y<v.lo-30||y>=v.hi;
    const remove=axis.vertical?y<v.lo:x<u.lo;
    if(!outside){
      if(remove){if(index>=0)axis.lines.splice(index,1)}
      else if(x>=u.lo&&y>=v.lo&&!axis.lines.includes(mm)){
        if(index>=0)axis.lines[index]=mm;
        else axis.lines.push(mm);
      }
    }
    release();bars='';
  };
  node.onpointercancel=node.onlostpointercapture=release;
}
installHandle(left,0);installHandle(top,1);
window.addEventListener('keydown',e=>{
  if(!drag)return;
  if(e.key==='Escape')release();
  e.preventDefault();e.stopImmediatePropagation();
},true);
window.addEventListener('blur',release);
(hooks.webglPause ||= []).push(release);

function handles(axes){
  const holder=$('rulerHandles');holder.replaceChildren();
  axes.forEach((axis,i)=>axis.lines.forEach((mm,j)=>{
    const at=pixel(axis,mm);
    if(at<axis.lo||at>axis.hi)return;
    const node=document.createElement('div');
    node.className=axis.vertical?'dragZ':'dragX';
    node.title=window.chiselT('Ziehen zum Verschieben · Zum Entfernen zurück aufs Lineal');
    node.style.left=(axis.vertical?axes[0].lo:at-6)+'px';
    node.style.top=(axis.vertical?at-6:axes[1].lo)+'px';
    holder.append(node);installHandle(node,i,j);
  }));
}

// Called after controls.update, before render. Axis scale is never inferred
// from a photograph, the selection, or a previously rounded label.
export function stepRulers(){
  const active=stage(), visible=active && (aids.rulers||aids.grid||aids.gridSnap);
  const pose=draftProjection(visible);
  grid.visible=!active || !isOrtho();
  snapButton.classList.toggle('active',!!pose && (aids.gridSnap || (aids.rulers && aids.guideSnap)));
  if(units.disabled!==!!mk.modal)units.disabled=!!mk.modal;
  const next=ui.state?.reference_scope;
  if(scope!==next){scope=next;release();sets.clear();previous=bars='';draftView.axes=null}
  if(!pose){
    release();draftView.axes=null;key=previous=bars='';
    if(!layer.hidden){layer.hidden=true;vp.style.removeProperty('--ruler-end')}
    return;
  }
  const w=vp.clientWidth,h=vp.clientHeight;
  const upper=Math.ceil(Math.max($('editViewButtons').getBoundingClientRect().bottom,
    $('editQuick').getBoundingClientRect().bottom)-vp.getBoundingClientRect().top)+5;
  const L=aids.rulers?44:0,T=aids.rulers?upper+30:0;
  if(w<=L||h<=T){release();draftView.axes=null;layer.hidden=true;previous='';return}
  if(key!==pose.key){release();key=pose.key;draftView.axes=null;bars=''}
  if(!sets.has(key))sets.set(key,[[],[]]);
  const axes=draftView.axes ||= sets.get(key).map((lines,i)=>({lines,vertical:i===1}));
  const ppm=h*pose.perMetre/1000;
  pose.dirs.forEach(([name,sign,origin],i)=>{
    const scale=ppm*sign*(i?-1:1);
    Object.assign(axes[i],{key:name,scale,zero:(i?h:w)/2-origin*1000*scale,lo:i?T:L,hi:i?h:w});
  });
  const hit=mk.modal?.draftHit;
  const position=[w,h,L,T,key,ppm,axes[0].zero,axes[1].zero,window.devicePixelRatio].join('/');
  const stamp=[position,revision,hit?.key,hit?.mm].join('/');
  if(stamp===previous)return;
  previous=stamp;
  layer.hidden=false;
  top.hidden=left.hidden=$('rulerHandles').hidden=!aids.rulers;
  if(aids.rulers)vp.style.setProperty('--ruler-end',(T+6)+'px');
  else vp.style.removeProperty('--ruler-end');
  top.style.top=upper+'px';left.style.top=T+'px';
  if(!drag && aids.rulers && bars!==position){handles(axes);bars=position}
  paintDraft(canvas,w,h,axes,aids,drag,hit,en);
}
