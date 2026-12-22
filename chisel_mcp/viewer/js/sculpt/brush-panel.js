// SPDX-License-Identifier: AGPL-3.0-or-later
import { $, hooks } from '../core.js';
import { vp, renderer } from '../scene.js';
import { sc, remember, profiles } from './state.js';
import { sm } from './mesh.js';
import { BRUSHES } from './brushes.js';

const tr=(de,en)=>window.chiselLang==='en'?en:de;
const label=()=>window.chiselT(BRUSHES.find(b=>b.id===sc.tool)?.name ?? sc.tool);
const canGuide=()=>['draw','crease'].includes(sc.tool);
const changing=()=>sc.busy || hooks.sculptStrokeActive?.();
const toggle=$('scProfile'), details=$('scDetails'), list=$('scBrushList');
let opened=false, lastTool, draft;
function node(tag, cls, text='') {
  const el=document.createElement(tag);
  el.className=cls;
  el.textContent=text;
  el.setAttribute('data-noi18n-text','');
  return el;
}
function button(title,run) {
  const b=node('button','scchip',title);
  b.type='button';
  b.addEventListener('click',()=>{ if(!changing()) {
    const viaWheel=quick.contains(b);
    run();
    if(viaWheel && wheel)closeWheel(true);
  } });
  return b;
}
function update(k,v) {
  sc.profile[k]=v;
  remember();
  sync();
}
function pair() {
  const row=node('div','scdir');
  for(const sharp of [false,true]) {
    const b=button(sharp?tr('Scharf','Sharp'):'Normal',()=>update('sharp',sharp));
    b.dataset.preset=String(sharp);
    row.append(b);
  }
  return row;
}
function setting(title,key) {
  const b=button('',()=>update(key,!sc.profile[key]));
  b.append(node('span','',title),node('b',''));
  b.dataset.field=key;
  return b;
}
function number(title,k,unit,min,max) {
  const row=node('label','scnum',title);
  const input=node('input','');
  input.type='number';input.min=min;input.max=max;
  input.dataset.value=k;
  input.title=tr('Enter übernimmt, Esc verwirft','Enter to apply, Esc to cancel');
  input.addEventListener('input',()=>{draft=input;});
  input.addEventListener('blur',()=>{draft=null;input.value=sc.profile[k];});
  input.addEventListener('keydown',e=>{
    if(e.key!=='Enter') return;
    e.preventDefault();
    if(input.value && input.reportValidity() && !changing()) {
      draft=null;update(k,input.valueAsNumber);
      input.blur();input.focus();
    }
  });
  row.append(input,node('span','',unit));
  return row;
}
function options(container,compact=false) {
  container.replaceChildren();
  if(sc.tool==='draw') {
    if(!compact) container.append(node('small','scsec',tr('Profil','Profile')));
    container.append(pair());
    if(!compact) container.append(setting(tr('Randabfall','Falloff'),'sharp'));
  }
  if(compact && sc.tool==='crease') {
    const dirs=node('div','scdir');
    for(const dir of $('sculptDir').querySelectorAll('button')){
      const b=button(dir.textContent,()=>dir.click());
      b.setAttribute('aria-pressed',dir.getAttribute('aria-pressed'));
      dirs.append(b);
    }
    container.append(dirs);
  }
  if(!compact) container.append(node('small','scsec',tr('Strich','Stroke')));
  if(canGuide()) {
    container.append(setting(tr('Stabilisieren','Stabilize'),'stabilize'));
    if(!compact) {
      const more=node('div','scLag');
      more.append(number(tr('Nachlauf','Lag'),'lag','px',2,40),number(tr('Dämpfung','Damping'),'damping','%',0,80));
      container.append(more);
    }
  }
  if(!compact || !canGuide()) {
    const front=setting(tr('Nur Vorderseite','Front faces only'),'front');
    front.title=tr('Nach Normalen beim Ansetzen. Keine Prüfung auf Verdeckung.','Uses normals at stroke start. Does not test occlusion.');
    container.append(front);
  }
}
function sync() {
  for(const root of [details, quick]) {
    for(const b of root.querySelectorAll('[data-preset]')) b.setAttribute('aria-pressed',String(sc.profile.sharp)===b.dataset.preset);
    for(const b of root.querySelectorAll('[data-field]')) {
      const key=b.dataset.field, on=sc.profile[key];
      b.setAttribute('aria-pressed',String(on));
      b.lastChild.textContent=key==='sharp'?(on?tr('Steil','Steep'):tr('Weich','Smooth'))+'  ▾':(on?tr('An','On'):tr('Aus','Off'));
    }
    for(const n of root.querySelectorAll('[data-value]')) if(n!==draft)n.value=sc.profile[n.dataset.value];
    const lag=root.querySelector('.scLag');
    if(lag)lag.hidden=!sc.profile.stabilize;
  }
}
function expand(value) {
  opened=value;
  toggle.setAttribute('aria-expanded',String(value));
  toggle.classList.toggle('on',value);
  toggle.textContent=label()+'   ·   Details   '+(value?'▴':'▾');
  list.hidden=value;
  details.hidden=!value;
  $('scRoll').scrollTop=0;
}
toggle.onclick=()=>{ if(!changing()) expand(!opened); };
function rebuild() {
  options(details);
  const reset=button(tr('Profil zurücksetzen','Reset profile'),()=>{
    profiles.reset(sc.tool);
    if(sc.tool==='crease' && sm.fixed) $('creaseLimit').click();
    remember();sc.onChange();sync();
  });
  reset.title=tr('Lädt die beim Öffnen gespeicherten Pinselwerte.','Restore the brush values saved when opening the viewer.');
  details.append(reset,button(tr('Zum Pinselraster','Brush grid'),()=>{expand(false);toggle.focus();}));
}
export function paintProfile(enabled) {
  enabled=enabled && !sm.draft && !sm.paintMask && !sc.strandMode && !sc.ballMode;
  toggle.hidden=!enabled;
  if(!enabled || sc.tool!==lastTool || !toggle.textContent) {
    if(!enabled || lastTool!==undefined) closeWheel();
    lastTool=sc.tool;
    rebuild();expand(false);
  }
  sync();
}
const canvas=renderer.domElement;
const quick=node('section','scQuick scProfileBox');
quick.hidden=true;
quick.setAttribute('role','dialog');
vp.append(quick);
let wheel;
export function closeWheel(focus=false) {
  quick.hidden=true;
  if(!wheel)return;
  wheel.hidden=true;
  wheel.classList.remove('edit-radial','scBrushWheel');
  wheel=null;
  if(focus && sc.on) canvas.focus({preventScroll:true});
}
function openQuick() {
  const title=node('div','scQuickTitle',tr('Pinsel','Brush'));
  title.append(node('small','','Esc'));
  options(quick,true);
  quick.prepend(title,node('small','scsec',label()));
  quick.append(button(tr('Links öffnen  ›','Open on left  ›'),()=>{
    closeWheel();expand(true);
    // Removing the flyout can fire a fresh pointerenter on the canvas.
    // Restore focus after the project-wide pointer focus handoff has run.
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      if(opened && !wheel && sc.on && [document.body,canvas].includes(document.activeElement))
        toggle.focus({preventScroll:true});
    }));
  }));
  sync();
  quick.hidden=false;
  const w=wheel.getBoundingClientRect(), v=vp.getBoundingClientRect();
  let x=w.right-v.left+6, y=w.top-v.top;
  if(x+quick.offsetWidth>v.width-8) {
    if(w.left-v.left>quick.offsetWidth+12)x=w.left-v.left-quick.offsetWidth-6;
    else {
      x=w.left-v.left+(w.width-quick.offsetWidth)/2;
      y=w.bottom-v.top+6;
      if(y+quick.offsetHeight>v.height-6)y=w.top-v.top-quick.offsetHeight-6;
    }
  }
  quick.style.left=Math.max(5,Math.min(v.width-quick.offsetWidth-5,x))+'px';
  quick.style.top=Math.max(5,Math.min(v.height-quick.offsetHeight-5,y))+'px';
  quick.querySelector('button').focus({preventScroll:true});
}
// Keep the original actions and their keyboard order. Sidebar menus stay lists.
export function placeWheel(menu,e) {
  closeWheel();
  wheel=menu;
  const r=vp.getBoundingClientRect();
  const slots=menu.children.length<=3 ? ['top','left','bottom'].slice(3-menu.children.length) : ['top','upper','lower','bottom'];
  [...menu.children].forEach((b,i)=>{ b.classList.add('scchip',slots[i]||'bottom'); });
  const title=node('div','scWheelTitle',tr('Optionen','Options'));
  title.append(node('small','','Sculpt'));
  const settings=button(tr('Pinsel-Einstellungen','Brush settings'),openQuick);
  settings.classList.add('right');settings.disabled=toggle.hidden || $('sculptTools').inert;
  menu.classList.add('edit-radial','scBrushWheel');
  menu.append(title,settings);
  menu.hidden=false;
  const compact=r.width<660;
  menu.style.left=Math.max(5,Math.min(r.width-menu.offsetWidth-6, e.clientX-r.left-menu.offsetWidth/2))+'px';
  menu.style.top=Math.max(6,Math.min(r.height-menu.offsetHeight-(compact?213:8), e.clientY-r.top-menu.offsetHeight/2))+'px';
  (settings.disabled?menu.querySelector('button:enabled'):settings)?.focus({preventScroll:true});
}
const guide=node('span','scGuide');
guide.id='scGuide';guide.hidden=true;vp.append(guide);
canvas.tabIndex=0;
window.addEventListener('pointerdown',e=>{
  if(!wheel || wheel.contains(e.target) || quick.contains(e.target))return;
  closeWheel();
  if(e.target===canvas && e.button===0) {
    e.preventDefault();e.stopImmediatePropagation();
  }
},true);
window.addEventListener('blur',()=>{if(draft)draft.blur();closeWheel();});
window.addEventListener('resize',()=>closeWheel());
window.addEventListener('keydown',e=>{
  if(!sc.on)return;
  if(e.key==='Escape') {
    if(draft){draft.value=sc.profile[draft.dataset.value];draft=null;}
    else if(!quick.hidden){quick.hidden=true;wheel?.querySelector('.right')?.focus({preventScroll:true});}
    else if(wheel)closeWheel(true);
    else if(opened && $('sculptTools').contains(e.target)){expand(false);toggle.focus();}
    else return;
    e.preventDefault();e.stopImmediatePropagation();return;
  }
  if (!wheel) return;
  if(!['Tab','Enter',' '].includes(e.key)) { e.stopImmediatePropagation();return; }
  if(e.key==='Tab'){
    const items=[...(quick.hidden?wheel:quick).querySelectorAll('button:enabled')];
    items[(items.indexOf(document.activeElement)+(e.shiftKey?items.length-1:1))%items.length].focus({preventScroll:true});
    e.preventDefault();e.stopImmediatePropagation();
  }
},true);
