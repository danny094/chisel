// SPDX-License-Identifier: AGPL-3.0-or-later
// Exercise the actual Edit radial listeners with controlled event ordering and time.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const listeners = new Map();
function element() {
  return {
    dataset: {}, replaceChildren(...items){this.children=items}, classList: {contains: name => name === 'edit-studio'}, style: {}, children: [],
    append(...items){this.children.push(...items)},
    contains(el){return this.children.includes(el)},
    getBoundingClientRect:()=>({left:0,top:0,width:500,height:400}),
    addEventListener(type,fn,opt){
      const list=listeners.get(type)||[];
      list.push({element:this,fn,capture:opt===true,once:opt?.once});
      listeners.set(type,list);
    },
  };
}
const window=element(), vp=element(), canvas=element(), radial=element(), input=element();
let hit=canvas, opened=0, pans=0, button, hidden=true;
Object.defineProperty(radial,'hidden',{get:()=>hidden,set:v=>{hidden=v;if(!v)opened++}});
const hooks={},mk={sel:'a',tool:'edit',selMode:'f'},ui={mode:'full'};
const controls={mouseButtons:{RIGHT:'pan'}};
const document={body:element(),createElement:element,elementFromPoint:()=>hit};
let picked=0,group;
const globals={window,document,ui,mk,controls,hooks,vp,renderer:{domElement:canvas},
  gl:{},paint:{},icon:()=>null,$:id=>id==='editRadial'?radial:element(),MOUSE:{ROTATE:'orbit'},
  maskById:()=>({id:'a',grouped:true,faces:[1,2,1]}),pickFace:()=>{picked++;return 0},
  previewInput:()=>false,selectionFor:()=>null,groupId:f=>f,setElements:(_,ids)=>{group=ids},
  refreshSelection:()=>{}, updateMaskBar:()=>{}};
canvas.addEventListener('pointerdown',()=>{button=controls.mouseButtons.RIGHT});
canvas.addEventListener('pointermove',()=>{if(button==='pan') pans++});
const source=readFileSync('chisel_mcp/viewer/js/masks/editradial.js','utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const navigation=readFileSync('chisel_mcp/viewer/js/viewport-menu.js','utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
canvas.hasPointerCapture=()=>false;
canvas.dispatchEvent=e=>fire(e.type,0,e);
globals.PointerEvent=class { constructor(type,props){ Object.assign(this,props,{type}) } };
globals.viewportMenu=runInNewContext(navigation+'\nviewportMenu',{...globals});
const close=runInNewContext(source+'\ninstallEditRadial',globals)({slots:()=>['split','bevel','extrude','inset','merge','connect'].map(key=>({key,label:key})),enabled:()=>false});
function fire(type,timeStamp,props={}) {
 let stopped=false,prevented=false;
 const e={type,isPrimary:true,pointerType:"mouse",target:canvas,button:2,pointerId:1,clientX:80,clientY:70,timeStamp,
   preventDefault(){prevented=true},stopPropagation(){stopped=true},stopImmediatePropagation(){stopped=true},...props};
 const list=listeners.get(type)||[];
 const path=[window,vp,e.target];
 for(const capture of [true,false]) for(const el of capture?path:[...path].reverse()){
   for(const cb of [...list]) if(cb.element===el && cb.capture===capture){
     if(cb.once)list.splice(list.indexOf(cb),1);
     cb.fn(e); if(stopped)return prevented;
   }
 }
 return prevented;
}
function down(extra) {close();hit=canvas;opened=pans=picked=0;fire('pointerdown',1000,extra)}
function up(time=1100,extra){fire('pointerup',time,extra)}
down();assert.equal(fire('contextmenu',1010),true);assert.equal(opened,0);
fire('pointermove',1020,{clientX:84});up();
assert.equal(pans,0);assert.equal(opened,1);assert.equal(picked,1);
fire('contextmenu',1110);assert.equal(opened,1);
fire('click',1120,{target:radial.children[0]});assert.deepEqual(group,[0,2]);
down();up();assert.equal(opened,1);assert.equal(fire('contextmenu',1102),true);
fire('keydown',1110,{key:'Escape'});assert.equal(hidden,true);
down();assert.equal(opened,0);up(1301);assert.equal(opened,1);assert.equal(fire('contextmenu',1302),true);
down();assert.equal(button,'pan');fire('pointermove',1020,{clientX:85});fire('pointermove',1040,{clientX:98});
fire('pointermove',1050);up();assert.equal(pans,3);assert.equal(opened,0);
assert.equal(controls.mouseButtons.RIGHT,'pan');
down();up(1090,{clientX:85});assert.equal(opened,0);
down();up();assert.equal(hidden,false);hooks.webglPause[0]();assert.equal(hidden,true);
for(const what of ['pointercancel','lostpointercapture','blur','keydown','outside','captured','switch']){
 down();
 if(what==='captured')hit=input;
 else if(what==='switch')mk.sel='b';
 else if(what!=='outside')fire(what,1030,{key:'Escape'});
 up(1100,what==='outside'?{target:input}:{});mk.sel='a';assert.equal(opened,0,what);
}
for(const props of [{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true},{target:input},{button:1},{button:0}]){
 down(props);assert.equal(fire('contextmenu',1010,props),false);up(1100,props);assert.equal(opened,0);
}
for(const field of ['modal','drag','creating','knife','eatMenu']){
 mk[field]=true;down();assert.equal(fire('contextmenu',1010),false);up();assert.equal(opened,0);mk[field]=null;
}
down();up();assert.equal(opened,1);assert.equal(fire('contextmenu',1210,{button:0}),false);
console.log('EDIT RMB OK: click, timing, continuous pan routing, cancel, UI, modifiers, modal and group pick');
