// SPDX-License-Identifier: AGPL-3.0-or-later
import { aids, unitRatio } from './rulerstate.js';
// Copyright (C) 2026 danny and Chisel contributors
import { $, hooks } from '../core.js';
import { camera, mk, vp } from '../scene.js';
import { screenOf } from './pick.js';
import { maskById } from './state.js';
import { groupColor } from './facegroups.js';
import { edgeMeasure, overview } from './dimensions.js';
import { currentExtrusion, reviseDistance } from './lastdepth.js';
import { saveMask } from './save.js';
import { editableMeasure } from './measureinput.js';

const mode=$('measureMode'), layer=$('measureLayer'), revision=$('measureLast');
const field=$('measureValue'), button=$('measureAdjust'), form=$('measureForm');
const format=n=>Number(n.toFixed(aids.unit==='m'?6:4)).toLocaleString(window.chiselLang==='en'?'en-US':'de-DE',{useGrouping:false,maximumFractionDigits:6});
let inputRatio=1000;
let editing=null, previous=null;
function stop() {
  editing=null;
  form.hidden=true;
  button.hidden=false;
}
function begin() {
  const s=currentExtrusion(mk,maskById(mk.sel));
  if (!s || revision.hidden) return;
  editing=s;
  field.setCustomValidity('');
  button.hidden=true; form.hidden=false;
  inputRatio=unitRatio(); $('measureUnit').textContent=aids.unit;
  field.value=format(Math.abs(s.distance)*inputRatio);
  field.focus(); field.select();
}
button.addEventListener('click',begin);
window.addEventListener('keydown',e=>{
  if (e.key==='F9' && !e.ctrlKey && !e.metaKey && !e.altKey && !revision.hidden && !editing &&
      !e.target.closest?.('input,select,textarea,[contenteditable]')) { e.preventDefault(); begin(); }
  if (e.key==='Escape' && editing) { e.preventDefault(); stop(); }
});
form.addEventListener('submit',e=>{
  e.preventDefault();
  const m=maskById(mk.sel), value=field.value.trim().replace(',','.');
  if (!editing || !/^\d*\.?\d+$/.test(value) ||
      !reviseDistance(mk,m,editing,Number(value)*1000/inputRatio*Math.sign(editing.distance))) {
    field.setCustomValidity(window.chiselT('Maß ungültig oder Bearbeitung nicht mehr aktuell.'));
    field.reportValidity(); return;
  }
  stop();
  saveMask(m);
});
field.addEventListener('input',()=>field.setCustomValidity(''));
$('measureCancel').addEventListener('click',stop);

function label(x,y,text,focus,hint) {
  const el=document.createElement('span');
  el.textContent=text;
  if (hint) {
    const note=document.createElement('small');
    note.textContent=hint;
    el.append(note);
  }
  el.className=focus?'measure-entry':'';
  const margin=hint?119:48;
  el.style.left=Math.min(layer.clientWidth-margin,Math.max(margin,x))+'px';
  el.style.top=Math.min(layer.clientHeight-35,Math.max(45,y))+'px';
  layer.append(el);
  // A short view axis can project onto another label. Stack these labels instead.
  if (hint) return;
  const box=el.getBoundingClientRect();
  const overlaps=[...layer.querySelectorAll('span')].slice(0,-1).map(b=>b.getBoundingClientRect());
  for (const dy of [0,30,-30,60,-60]) {
    if (overlaps.every(r=>box.right<r.left || box.left>r.right || box.bottom+dy<r.top || box.top+dy>r.bottom)) {
      el.style.top=parseFloat(el.style.top)+dy+'px';
      break;
    }
  }
}
function draw({a,b,color,text,typing,hint},rect) {
  const [ax,ay,az]=screenOf(a), [bx,by,bz]=screenOf(b || a);
  if (az>1 || bz>1 || az< -1 || bz< -1) return;
  const x=ax-rect.left, y=ay-rect.top, dx=bx-ax, dy=by-ay;
  const size=Math.hypot(dx,dy);
  if (!text && size<36) return;
  const side=((x+dx/2-rect.width/2)*(-dy)+(y+dy/2-rect.height/2)*dx)<0?-1:1;
  const offset=text?29:34;
  const ox=size>1?-dy/size*offset*side:0, oy=size>1?dx/size*offset*side:-32;
  if (b && size>1 && mode.value!=='off') {
    function stroke(px,py,w,h,guide) {
      const line=document.createElement('i');
      if (guide) line.className='guide';
      Object.assign(line.style,{left:px+'px',top:py+'px',width:Math.hypot(w,h)+'px',color:color||'#dededc',
        transform:'rotate('+Math.atan2(h,w)+'rad)'});
      layer.append(line);
    }
    stroke(x,y,ox,oy,true);
    stroke(x+dx,y+dy,ox,oy,true);
    stroke(x+ox,y+oy,dx,dy,false);
  }
  const extra=text?2.6:1;
  label(x+dx/2+extra*ox,y+dy/2+extra*oy,text || format(a.distanceTo(b)*unitRatio())+' '+aids.unit,typing,hint);
}

function active(md) {
  const inset=md.kind==='inset', scale=md.kind==='scale';
  if (md.xyz || md.invalidField || !md.c || (!inset && !editableMeasure(md))) return null;
  const typed=inset?md.number:md.entry;
  if (mode.value==='off' && !typed) return null;
  const rotate=md.kind==='rotate';
  const value=rotate ? (md.angle||0)*180/Math.PI : inset ? md.t*1000 : scale ? (md.factor??1) : (md.distance??0)*unitRatio();
  const unit=rotate?'°':scale?' ×':inset?' mm':' '+aids.unit;
  const text=typed ? (md.sign<0?'−':'')+typed.replace('.',window.chiselLang==='en'?'.':',') : format(value);
  const face=md.made?.faces?.[0] ?? md.faces?.[0];
  const hint=typed?'Enter übernehmen · Esc abbrechen':rotate?'Winkel eingeben':scale?'Faktor eingeben':'Zahl tippen für exaktes Maß';
  return {a:md.c,b:md.measureEnd,color:groupColor(md.m.faces[face]),
    text:text+unit,hint:window.chiselT(hint),typing:!!typed};
}

export function stepMeasures() {
  const m=mk.sel && document.body.classList.contains('edit-studio') && maskById(mk.sel);
  const valid=m?.grouped && m.space && !mk.drag && !mk.creating && (!m.modifiers?.some(x=>x.show!==false) || mk.modal?.kind==='rotate');
  const last=valid && currentExtrusion(mk,m);
  if (editing && last!==editing) stop();
  if (revision.hidden!==!last) revision.hidden=!last;
  if (!valid || (mode.value==='off' && !mk.modal)) {
    previous=null;
    if (layer.childNodes.length) layer.replaceChildren();
    return;
  }
  const md=mk.modal;
  if (md?.blocked || (md && md.m!==m)) { previous=null; layer.replaceChildren(); return; }
  const signature=[aids.unit,!!camera.userData?.draftNormal,m,mk.views.get(m.id),mode.value,mk.hover?.face,mk.hover?.edge?.a,mk.hover?.edge?.b,
    mk.history.get(m.id)?.at(-1),m.v, ...camera.matrixWorld.elements,camera.aspect,camera.zoom,vp.clientWidth,vp.clientHeight];
  signature.push(md,md?.xyz,md?.invalidField,md?.distance,md?.measureEnd?.x,md?.measureEnd?.y,md?.measureEnd?.z,md?.axis,
    md?.entry,md?.number,md?.factor,md?.angle,md?.t,md?.sign,md?.pickingPlane,md?.pickingBase,md?.confirming);
  if (previous && signature.every((v,i)=>previous[i]===v)) return;
  previous=signature;
  layer.replaceChildren();
  const entries=md?[active(md)].filter(Boolean):mode.value==='all'?overview(m,camera.position):edgeMeasure(m,mk.hover);
  if (!entries.length) return;
  const rect=layer.getBoundingClientRect();
  for (const entry of entries) draw(entry,rect);
}
(hooks.webglPause ||= []).push(()=>{stop();revision.hidden=true;layer.replaceChildren();previous=null;});
