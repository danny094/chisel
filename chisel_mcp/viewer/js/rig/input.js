// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { renderer } from '../scene.js';
import { isTyping } from '../core.js';
import { sample, find, joint, posed, tr, xyz, allowed } from './model.js';
import { local, onPlane, constrained, pick } from './view.js';

const canvas=renderer.domElement;
const eat=e=>{e.preventDefault();e.stopImmediatePropagation();};
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));

export function setAngle(n,axis,v) {
  const i=xyz.indexOf(axis);
  if (i<0 || !allowed(n).includes(axis)) return;
  n.angles[i]=n.kind==='hinge'?clamp(v,n.min,n.max):clamp(v,-180,180);
}

export function bindInput(getState, render, preview, command) {
  let mouse;
  function finish(s) {
    s.live=null;
    s.action=null;s.menu=null;s.tool=null;s.ghost=null;s.message='';
    render();
  }
  function start(s,type,e) {
    const n=find(s);
    if (!n) return;
    const p=s.positions[n.id], xy=e?local(e):mouse;
    const a={type,origin:p,p,xy,axis:null,size:n.size};
    if(type==='rotate') a.axis=n.kind==='hinge'?n.axis:allowed(n).includes('Y')?'Y':allowed(n)[0];
    s.action=a;s.menu=null;s.message='';
    render();
  }
  function commit(s,other=null) {
    const n=find(s),a=s.action;
    if(!a||!n||a.invalid) return;
    const next=structuredClone(s.nodes), node=next.find(j=>j.id===n.id);
    let selected=n.id, goal=null;
    if(a.type==='size') node.size=a.size;
    if(a.type==='end') node.p=a.p;
    if(a.type==='goal') goal={id:n.id,p:a.p};
    if(a.type==='rotate') setAngle(node,a.axis,a.angle??node.angles[xyz.indexOf(a.axis)]);
    if(a.type==='attach') {
      if(other){
        if(other.id===n.id||other.parent||other.kind==='root'){
          s.message=tr('Freies Kindgelenk wählen.','Choose a joint without a parent.');render();return;
        }
        next.find(j=>j.id===other.id).parent=n.id;
        selected=other.id;
      }else{
        const end=joint('end',a.p,n);
        next.push(end); selected=end.id;
      }
    }
    finish(s);
    preview(next,selected,goal);
  }
  function place(s,e) {
    const p=onPlane(e,s.depth);
    if(!p){ s.message=tr('Vorderansicht wählen.','Choose front view.');render();return; }
    const n=joint(s.tool,p);
    finish(s);
    preview([...s.nodes,n],n.id);
  }
  // Only one in-flight, disposable solve per drag. Commit re-evaluates the final
  // pointer position independently. No late response may touch the saved state.
  async function sampleDrag(s,a,n) {
    if(a.evaluating || !s.drag) return;
    a.evaluating=true;
    try {
      const nodes=structuredClone(s.nodes);
      if(a.type==='rotate')setAngle(nodes.find(j=>j.id===n.id),a.axis,a.angle);
      const result=await sample(s,nodes,a.type==='goal'?{id:n.id,p:a.p}:null);
      if(!s.closed && a===s.action)s.live=result;
    } catch { /* commit reports any rejected target */ }
    finally { a.evaluating=false; }
  }
  function move(s,e) {
    mouse=local(e);
    if(s.tool) {
      const p=onPlane(e,s.depth);
      s.ghost=p?{kind:s.tool,p,size:s.tool==='root'?38:30,color:s.tool==='root'?'main':'arm'}:null;
    }
    const a=s.action,n=find(s);
    if(!a || !n) return;
    a.xy??=mouse;
    if(a.type==='size'){
      a.size=clamp(n.size+Math.round(mouse[0]-a.xy[0]),12,80);
      render(); return;
    }
    if(a.type==='rotate'){
      const d=mouse[0]-a.xy[0]-(mouse[1]-a.xy[1]);
      a.angle=n.angles[xyz.indexOf(a.axis)]+d*.5;
      sampleDrag(s,a,n);
      return;
    }
    const p=constrained(e,a);
    a.invalid=!p;
    if(p) { s.message=''; a.p=p; if(a.type==='goal')sampleDrag(s,a,n); }
    else {s.message=tr('Ansicht für diese Achse drehen.','Orbit to see this axis.');render();}
  }
  function down(e) {
    const s=getState();
    if(!s) return;
    const tool=e.target.closest('.rig-tools button:enabled');
    if(tool && !s.busy && e.button===0) {
      s.palette={id:e.pointerId,kind:tool.dataset.rigAction};
      return;
    }
    if(e.target!==canvas||e.button===1) return;
    eat(e);
    if(isTyping(document.activeElement)) document.activeElement.blur();
    if(s.busy) return;
    const hit=pick(s,e);
    mouse=local(e);
    if(e.button===2){
      if(s.action || s.tool){finish(s);return;}
      if(hit&&hit.id===s.selected&&!s.pose&&!posed(s)&&!['end','target'].includes(hit.kind)) {
        s.menu=local(e);render();
      }
      return;
    }
    if(s.menu){finish(s);return;}
    if(s.tool){place(s,e);return;}
    if(s.action){
      move(s,e);
      if(!s.action.invalid)commit(s,hit);
      return;
    }
    s.message='';s.selected=hit?.id||null;
    if(!hit){render();return;}
    let type;
    if(!s.pose&&hit.kind==='end'&&!posed(s)) type='end';
    if(s.pose && s.simple && hit.kind==='target') type='goal';
    if(!s.fixes?.length && s.pose && !s.simple && !['target','end'].includes(hit.kind)) type='rotate';
    if(type) {
      s.drag={id:e.pointerId,xy:local(e),type};
      canvas.setPointerCapture(e.pointerId);
    }
    render();
  }
  function motion(e) {
    const s=getState();
    if(!s||s.busy) return;
    mouse=local(e);
    if(s.palette && s.palette.id===e.pointerId && e.target===canvas){
      s.tool=s.palette.kind; s.menu=null;
    }
    if(e.target!==canvas) return;
    if(s.drag && !s.action){
      const xy=local(e);
      if(Math.hypot(...xy.map((v,i)=>v-s.drag.xy[i]))<4) return;
      start(s,s.drag.type,e);s.action.xy=s.drag.xy;
    }
    move(s,e);
  }
  function up(e) {
    const s=getState();
    if(!s) return;
    mouse=local(e);
    if(s.palette){
      const t=s.palette;s.palette=null;
      if(e.target===canvas && !s.busy) {s.tool=t.kind;place(s,e);}
      return;
    }
    if(s.drag?.id!==e.pointerId) return;
    s.drag=null;eat(e);
    if(s.action){move(s,e);if(s.action.invalid)finish(s);else commit(s);}
  }
  function key(e){
    const s=getState();
    if(!s || isTyping(e.target)||e.target.closest?.('dialog[open]')) return;
    const k=e.key.toUpperCase();
    if((e.metaKey||e.ctrlKey)&&k!=='Z') return;
    if(!['X','Y','Z','G','S','ESCAPE','ENTER','TAB','R','T','B','D','F','M','A','DELETE','BACKSPACE'].includes(k)) return;
    eat(e);
    if(s.busy || e.repeat) return;
    const n=find(s);
    if(k==='ESCAPE'&&s.binding){command('abort');return;}
    if(k==='ESCAPE'){s.drag=null;s.palette=null;finish(s);return;}
    if(s.action){
      if(k==='ENTER') commit(s);
      else if(xyz.includes(k)&&['attach','end'].includes(s.action.type)){
        s.action.axis=k;s.action.invalid=false;s.action.p=s.action.origin;s.message='';render();
      }
      return;
    }
    if(k==='Z'&&(e.metaKey||e.ctrlKey)) command(e.shiftKey?'redo':'undo');
    if(!s.tool&&n&&k==='S'&&!s.pose&&n.kind!=='end') start(s,'size');
    if(!s.tool&&n&&k==='G'&&n.kind==='end'&&!s.pose&&!posed(s)) start(s,'end');
  }
  window.addEventListener('pointerdown',down,true);
  window.addEventListener('pointermove',motion,true);
  window.addEventListener('pointerup',up,true);
  window.addEventListener('pointercancel',()=>{
    const s=getState();if(s){s.drag=null;s.palette=null;finish(s);}
  },true);
  window.addEventListener('contextmenu',e=>{if(getState()&&(e.target===canvas||e.target.closest(".rig-menu"))) eat(e);},true);
  window.addEventListener('keydown',key,true);
  return type=>start(getState(),type);
}
