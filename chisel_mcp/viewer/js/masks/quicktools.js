// SPDX-License-Identifier: AGPL-3.0-or-later
import { aids, unitRatio } from './rulerstate.js';
// Copyright (C) 2026 danny and Chisel contributors
// Tool adapters only. The active modal owns the preview, validation and history.
import { mk } from '../scene.js';
import { axes, components } from './components.js';
import { clearNumber, editableMeasure } from './measureinput.js';
import { setBevelWidth, setSegs } from './bevelmodal.js';
import { setInsetWidth, insetKey } from './insetmodal.js';
import { setLoopCount } from './loopcut.js';
import { modalMove } from './select.js';

const transform = (md,key,name,unit,ratio,preview) => ({
  key,name, fields: axes.map((axis,i) => ({
    label:axis.toUpperCase(),unit,axis,
    value:() => components(md)[i]*ratio,
    valid:n => md.kind !== 'scale' || n > 0,
    write(n) {
      // Keep untouched axes neutral on the first manual entry. Only reuse
      // components of an explicit value, never the trip to the controls.
      const xyz = md.xyz || (md.entry ? components(md) : Array(3).fill(md.kind === 'scale' ? 1 : 0));
      if (md.part && md.kind==='scale') xyz.fill(n);
      else xyz[i] = n/ratio;
      clearNumber(md);
      md.axis=null;
      md.xyz=xyz;
      preview(mk.mouse);
    }
  }))
});

const width = (get,set) => ({label:'Breite',unit:'mm',value:()=>get()*1000,valid:n=>n>0,write:set});
const count = (md,label,max,write) => ({label,integer:true,value:()=>md.n,
  valid:n=>Number.isInteger(n) && n>=1 && n<=max, write, range:'1–'+max});

export function quickTool(md,preview=modalMove) {
  switch (md.kind) {
    case 'grab': return md.m?.space && md.m.grouped && !mk.objModal ?
      transform(md,'G','Verschieben',aids.unit,unitRatio(),preview) :
      transform(md,'G','Verschieben','mm',1000,preview);
    case 'scale': return transform(md,'S','Skalieren','×',1,preview);
    case 'rotate': return transform(md,'R','Drehen','°',180/Math.PI,preview);
    case 'extrude': return {key:'E',name:'Extrudieren', fields:[
      {label:'Weg',unit:aids.unit,value:()=>unitRatio()*(md.exact ?? md.distance ?? 0),
        valid:n=>Math.abs(n)>=.00001*unitRatio(), write(n) {
          md.entry=String(Math.abs(n)); md.sign=Math.sign(n);
          md.incomplete=false; md.exact=n/unitRatio();
          modalMove(mk.mouse);
        }}]};
    case 'inset': return {key:'I',name:'Inset',fields:[width(()=>md.t,n=>setInsetWidth(md,n))],
      toggle:()=>insetKey({key:'i'})};
    case 'bevel': return {key:'Ctrl+B',name:'Bevel',fields:[
      width(()=>md.w,n=>setBevelWidth(md,n)),count(md,'Segmente',12,setSegs)]};
    case 'bridge': return {name:'Überbrücken',fields:[]};
    case 'loopcut': return {key:'Ctrl+R',name:'Ring-Schnitt',fields:[count(md,'Schnitte',24,setLoopCount)]};
  }
}

export function hasQuickTool(md) {
  if (!md?.m?.space || !md.m.grouped) return false;
  if (md.kind==='bevel') return md.modifier;
  if (md.kind==='bridge' || md.kind==='loopcut' || md.kind==='inset') return true;
  if (md.kind==='grab' && md.fromDrag) return true; // live readout during pointer capture
  return editableMeasure(md,true);
}
