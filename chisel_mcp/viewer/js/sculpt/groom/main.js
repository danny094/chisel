// SPDX-License-Identifier: AGPL-3.0-or-later
import {showTarget,clearTarget} from './overlay.js';
import { $,api,hooks,isTyping } from '../../core.js';
import { renderer,loadVersion,vp } from '../../scene.js';
import { sc,sculptStatus } from '../state.js';
import { sm } from '../mesh.js';
import { th } from '../threads.js';
import { setDrawer,setNetMenu } from '../studio.js';
import { g,tr,panel,render,dismiss } from './panel.js';
import { clear,paint,gestureStart,markRoots,syncVisibility } from './preview.js';

const canvas=renderer.domElement;
const ring=document.createElement('div');
ring.id='groomRing';ring.hidden=true;document.body.append(ring);
let gesture,saved=[],generation=0;
function post(args){
  return api('/api/sculpt/groom',{method:'POST',body:JSON.stringify({
    object:sm.obj,revision:sm.revision,generation:sm.savedMasks?.generation,
    mask:g.mask,ratio:g.ratio,token:g.token,...args})});
}
function display(){
  if(g.on)showTarget(g.mask,g.targets);
  paint(g.rows,g.id,g.mask,g.on,g.counts);
  hooks.refreshTree?.();
  if(g.on)render();
}
function message(){
  const summary=g.rows.filter(t=>t.mask===g.mask).map(t=>(g.counts[t.id]||0)+' / '+t.count);
  sculptStatus('Groom · '+(summary.join('   ·   ')||tr('Nur in Zielmaske','Target mask only')));
}
g.refresh=()=>{display();message();};
function end(){
  clearTarget();g.targets=null;dismiss();gesture=null;g.on=sc.busy=g.pending=false;ring.hidden=panel.hidden=true;
  $('sculptTools').classList.remove('grooming');
  g.rows=saved;g.token=null;g.counts={};g.dirty=false;
  sc.onChange?.();display();sculptStatus('');
}
g.exit=async save=>{
  if(g.pending)return;
  if(!save&&g.dirty&&!confirm(tr('Groom-Entwurf verwerfen?','Discard groom preview?')))return;
  try{
    g.pending=true;render();
    if(save&&g.dirty){
      const result=await post({op:'apply'});
      saved=g.rows;sm.hasGroom=!!saved.length;
      end();
      loadVersion(result.version);
      sculptStatus(tr('Groom gespeichert','Groom saved'));
    }else{
      await post({op:'cancel'});end();
    }
  }catch(e){g.pending=false;render();sculptStatus(e.message,true);}
};
g.run=async args=>{
  if(g.pending||!g.on)return;
  const cur=generation;
  g.pending=true;render();dismiss();
  try{
    const r=await post(args);
    if(cur!==generation)return;
    if(r.targets)g.targets=r.targets;
    Object.assign(g,{token:r.token,rows:r.tufts,counts:r.counts,undo:r.undo,redo:r.redo,dirty:r.dirty});
    if(args.op==='plant')g.id=r.tufts.at(-1).id;
    if(!g.rows.some(t=>t.id===g.id))g.id=null;
    if(['open','undo','redo'].includes(args.op)){
      const t=g.rows.find(t=>t.id===g.id);
      if(t)g.cfg=structuredClone(t.config);
    }
    message();
  }catch(e){
    if(args.op==='open')end();
    sculptStatus(e.message,true);
  }finally{
    if(cur===generation){g.pending=false;display();}
  }
};
g.open=(mid,id)=>{
  if(sc.busy||!sm.mesh||g.on)return;
  if(sm.groomBlocked){sculptStatus(tr('Groom braucht die unveränderte Basisfläche ohne Modifier','Groom requires an unmodified skin'),true);return;}
  const masks=sm.savedMasks?.parts[sm.obj];
  if(sc.dirty||sc.ballMode||sm.draft||sc.strandMode||th.on||sm.isolation||sm.look?.opacity===0||hooks.sculptStrokeActive?.()){
    sculptStatus(tr('Zuerst sichtbare, unveränderte Oberfläche herstellen.','Start on a visible, clean surface.'),true);return;
  }
  if(!masks?.masks.length){sculptStatus(tr('Zuerst Maske speichern','Save a mask first'),true);return;}
  generation++;g.on=sc.busy=true;g.mask=mid||masks.active||masks.masks[0].id;
  g.id=id||null;g.tool=id?'curve':'plant';g.fold=false;
  sc.marked.clear();setDrawer(true,false);setNetMenu(false);
  $('sculptTools').classList.add('grooming');panel.hidden=false;
  sc.onChange?.();g.run({op:'open'});
};
$('groomTool').onclick=()=>g.open();
hooks.groomSeam=(marker)=>{
  if(!saved.length)return;
  paint(saved,null,null,false);
  if(marker!==null)markRoots(saved,marker);
};
hooks.groomRender=()=>{
  syncVisibility();
  if(g.on)render();
};
hooks.groomClear=()=>{generation++;clear();saved=g.rows=[];if(g.on)end();};
hooks.groomLoad=async active=>{
  const cur=++generation;
  if(!active)return;
  try{
    const r=await post({op:'read'});
    if(generation===cur&&!g.on){saved=g.rows=r.tufts;display();}
  }catch(e){sculptStatus(e.message,true);}
};
function stop(e){e.preventDefault();e.stopImmediatePropagation();}
for(const [id,fn] of [['sculptUndo',()=>g.run({op:'undo'})],['sculptDone',()=>g.exit(true)],['sculptDiscard',()=>g.exit(false)]]){
  $(id).addEventListener('click',e=>{if(g.on){stop(e);fn();}},true);
}
window.addEventListener('keydown',e=>{
  if(!g.on)return;
  if(e.key==='Escape'){
    stop(e);if(dismiss())return;
    if(gesture){gesture=null;display();return;}
    g.exit(false);return;
  }
  if(isTyping(e.target))return;
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){
    stop(e);
    if(e.shiftKey?g.redo:g.undo)g.run({op:e.shiftKey?'redo':'undo'});
  }else if(e.key!=='Tab'&&e.key!=='Enter'&&e.key!==' ')e.stopImmediatePropagation();
},true);
for(const type of ['click','contextmenu','pointerdown']){
  $('sculptParts').addEventListener(type,e=>{
    if(g.on&&!e.target.closest('.gTree'))stop(e);
  },true);
}
function cursor(e){
  ring.hidden=e.target!==canvas;
  Object.assign(ring.style,{width:g.radius*2+'px',height:g.radius*2+'px',left:e.clientX+'px',top:e.clientY+'px'});
}
vp.addEventListener('pointerdown',e=>{
  if(!g.on||e.button!==0||e.target!==canvas)return;
  stop(e);if(g.pending||gesture||!sm.mesh.visible)return;
  gesture=gestureStart(e,g);
  if(!gesture){sculptStatus(tr('Sichtbare Zielstelle wählen','Pick a visible target'),true);return;}
  canvas.setPointerCapture(e.pointerId);
  gesture.add(e);if(g.tool!=='plant')g.id=gesture.id;
},true);
vp.addEventListener('pointermove',e=>{
  if(!g.on)return;
  cursor(e);if(e.target!==canvas)return;
  if(!e.buttons||gesture)e.stopImmediatePropagation();
  if(gesture?.eid!==e.pointerId)return;
  const a=gesture.add(e);
  if(a.op==='paint'&&a.mode!=='comb'){
    const rows=g.rows.map(t=>t.id!==a.active?t:{...t,guide:t.guide.map((q,i)=>q.map((x,j)=>x+a.delta[j]*Math.min(1,i/a.index)**1.5))});
    paint(rows,g.id,g.mask,true);
  }
},true);
vp.addEventListener('pointerup',e=>{
  if(!gesture||gesture.eid!==e.pointerId)return;
  stop(e);const a=gesture.add(e);gesture=null;
  if(a.op==='paint'&&Math.hypot(...a.delta)<1e-5){
    g.cfg=structuredClone(g.rows.find(t=>t.id===g.id).config);g.refresh();return;
  }
  g.run(a);
},true);
canvas.addEventListener('pointerleave',()=>ring.hidden=true);
function abort(){if(gesture){gesture=null;display();}}
for(const k of ['lostpointercapture','pointercancel'])canvas.addEventListener(k,abort);
window.addEventListener('blur',abort);
