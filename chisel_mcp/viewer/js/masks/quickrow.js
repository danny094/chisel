// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, hooks } from '../core.js';
import { mk } from '../scene.js';
import { cancelModal, confirmModal } from './select.js';
import { cancelObjModal, confirmObjModal, objModalMove } from './objxform.js';
import { innerMiterButton } from './bevelcorner.js';
import { setInnerMiter } from './bevelmodal.js';
import { hasQuickTool, quickTool } from './quicktools.js';

const panel=$('editQuick');
const current=()=>mk.objModal || mk.modal;
const cancel=()=>active===mk.objModal ? cancelObjModal() : cancelModal();
const confirm=()=>active===mk.objModal ? confirmObjModal() : confirmModal();
const en=window.chiselLang==='en';
const tr=s=>window.chiselT(s);
let active=null, tool, inputs, accept, toggle, badge;
function make(tag,text,parent=panel) {
  const el=document.createElement(tag);
  if (text) el.textContent=text;
  parent.append(el);
  return el;
}
function button(text,fn) {
  const b=make('button',tr(text));
  b.type='button';
  b.className='edit-chip';
  b.onclick=()=>{ if (active && active===current() && !active.confirming) fn(); };
  return b;
}
function format(value,integer,unit) {
  const raw=integer ? String(value) : value.toFixed(unit==='m'?5:unit==='cm'?3:2).replace(/(\.\d\d\d*?)0+$/,'$1');
  return en ? raw : raw.replace('.',',');
}
function change(el,field) {
  if (!active || active!==current() || active.confirming) return;
  const raw=el.value.trim().replace(',','.');
  const n=Number(raw);
  const ok=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) && Number.isFinite(n) && field.valid(n);
  el.setAttribute('aria-invalid',String(!ok));
  active.invalidField=inputs.some(i=>i.getAttribute('aria-invalid')==='true');
  if (ok) field.write(n);
  sync();
}
function mount(md) {
  panel.replaceChildren();
  active=md;
  panel.hidden=!md;
  if (!md) { inputs=tool=accept=toggle=badge=null; return; }
  tool=quickTool(md,md===mk.objModal ? objModalMove : undefined);
  panel.setAttribute('aria-label',tr(tool.name));
  if (tool.key) make('kbd',en?tool.key:tool.key.replace('Ctrl','Strg'));
  badge=make('strong',tr(tool.name));
  if (md.kind==='bridge') {
    const label=make('span');
    label.className='bridge-status';
    label.setAttribute('role','status');
  }
  inputs=tool.fields.map(field=>{
    const label=make('label');
    make('span',tr(field.label),label);
    const el=make('input','',label);
    el.type='text'; el.inputMode=field.integer?'numeric':'decimal';
    el.maxLength=14; el.autocomplete='off'; el.spellcheck=false;
    el.dataset.field=field.axis || field.label;
    el.setAttribute('aria-label',tr(field.label)+' '+(field.unit || field.range));
    if (field.range) el.title=field.range;
    if (field.unit) make('span',field.unit,label);
    // WebKit can put its caret back after focus/click. Replace the readout on
    // the first typed character, preserving subsequent clicks for caret edits.
    let replace=false;
    el.onfocus=()=>{ replace=true; el.select(); };
    el.addEventListener('pointerdown',()=>{
      replace=document.activeElement!==el;
    });
    el.addEventListener('click',()=>{
      if (replace) requestAnimationFrame(()=>{ if (replace && document.activeElement===el) el.select(); });
    });
    el.addEventListener('keydown',e=>{
      if (replace && !e.metaKey && !e.ctrlKey && !e.altKey &&
          (e.key.length===1 || e.key==='Backspace' || e.key==='Delete')) el.select();
      if (e.key!=='Shift') replace=false;
    });
    el.addEventListener('input',()=>{ replace=false; });
    el.oninput=()=>change(el,field);
    return el;
  });
  toggle=tool.toggle ? button('Region',tool.toggle) : null;
  if (md.kind==='bevel' && md.modifier) {
    panel.append(innerMiterButton(md.miter_inner, value => setInnerMiter(md,value), 'edit-chip'));
  }
  if (md.modifier && md.m.grouped && md.m.space && md.sel.size>1) {
    const skip=button('Kanten ausnehmen',()=>{
      md.excludeMode=!md.excludeMode;
      skip.setAttribute('aria-pressed',String(md.excludeMode));
      skip.textContent=tr(md.excludeMode?'Zur Breite':'Kanten ausnehmen');
    });
  }
  button('Abbrechen',cancel);
  accept=button('Übernehmen',confirm);
  accept.classList.add('edit-primary');
  if (md.kind==='bevel') accept.title=tr('Als Modifier übernehmen');
}
function sync() {
  const md=active;
  if (!md) return;
  const fixed=!!(md.fromDrag || md.confirming);
  for (const [i,el] of inputs.entries()) {
    const f=tool.fields[i];
    if (el.disabled!==fixed) el.disabled=fixed;
    if (document.activeElement!==el && el.getAttribute('aria-invalid')!=='true') {
      const typing=md.kind==='bevel' && !f.integer && md.number!=null && !Number.isFinite(parseFloat(md.number));
      const value=typing ? md.number : format(f.value(),f.integer,f.unit);
      if (el.value!==value) el.value=value;
    }
    el.parentElement.classList.toggle('locked',!!f.axis && md.axis===f.axis);
  }
  if (toggle) {
    const title=tr(md.individual?'Einzeln':'Region')+' ⇄';
    if (toggle.textContent!==title) toggle.textContent=title;
  }
  const name=tr(tool.name);
  const hint=md.kind==='rotate' && !md.axis && !md.xyz ? tr('Blickachse') : '';
  if (badge.title!==hint) badge.title=hint;
  if (badge.textContent!==name) badge.textContent=name;
  if (md.kind==='bridge') {
    const label=panel.querySelector('.bridge-status');
    const value=md.problem && !md.first && !md.hover ? md.hint : md.label+' · '+md.hint;
    if (label.textContent!==value) label.textContent=value;
    label.classList.toggle('err',md.problem);
    label.classList.toggle('ready',!!md.plan);
    if (accept.hidden!==!md.plan) accept.hidden=!md.plan;
  }
  const invalid=!!((md.kind==='bridge' && !md.plan) || fixed || md.invalidField || md.incomplete || md.blocked ||
    (md.kind==='loopcut' && !md.ring) || (md.kind==='bevel' && (!md.w || (md.number!=null && !Number.isFinite(parseFloat(md.number))))) ||
    (md.kind==='inset' && !md.t) || (md.kind==='extrude' && !md.distance));
  if (accept.disabled!==invalid) accept.disabled=invalid;
}
panel.addEventListener('keydown',e=>{
  e.stopPropagation();
  if (e.isComposing || !active || active!==current()) return;
  const i=inputs.indexOf(e.target);
  if (e.key==='Escape') { e.preventDefault(); cancel(); }
  else if ((i!==-1 || e.target.matches('.bevel-corner')) && (e.key==='Enter' || e.code==='NumpadEnter')) {
    e.preventDefault();
    if (!accept.disabled) confirm();
  } else if (i!==-1 && e.key==='Tab' && inputs.length===3) {
    e.preventDefault(); inputs[(i+(e.shiftKey?2:1))%3].focus();
  }
});
panel.addEventListener('wheel',e=>e.stopPropagation(),true);
(hooks.webglPause ||= []).push(()=>mount(null));
hooks.stepQuick = function stepQuick() {
  const md=mk.objModal || (hasQuickTool(mk.modal) && document.body.dataset.meshMode==='edit' ? mk.modal : null);
  if (active!==md) mount(md);
  if (md) sync();
};

// The view menu also contains project references. Reserve its actual translated
// width; never resize the canvas or move a camera to make space for the row.
const menus=[$('editViewButtons'),$('objectViewButtons')];
const reserve=new ResizeObserver(()=>{
  const width=Math.max(...menus.map(menu=>menu.getBoundingClientRect().width));
  panel.style.setProperty('--menu-space', Math.ceil(width+36)+'px');
});
menus.forEach(menu=>reserve.observe(menu));
