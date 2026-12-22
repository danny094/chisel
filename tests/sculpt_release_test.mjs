// SPDX-License-Identifier: AGPL-3.0-or-later
// A release and a second down can both precede a scheduled frame.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as THREE from '../chisel_mcp/viewer/vendor/three/build/three.module.min.js';
import * as profiles from '../chisel_mcp/viewer/js/sculpt/profiles.js';
import * as brushes from '../chisel_mcp/viewer/js/sculpt/brushes.js';
const original=fs.readFileSync('chisel_mcp/viewer/js/sculpt/input.js','utf8').replace(/^import .*$/gm,'').replace('export function hideRing','function hideRing');
const quiet=()=>{};
function trial(mode){
 const vp={addEventListener(k,fn){this[k]=fn}},raf=[];
 const canvas={clientHeight:600,getBoundingClientRect:()=>({left:0,top:0,width:600,height:600}),setPointerCapture:quiet};
 const camera=new THREE.PerspectiveCamera(45,1,.01,100);
 camera.position.z=1/Math.tan(Math.PI/8);camera.updateMatrixWorld();
 const geo=new THREE.PlaneGeometry(2,2,200,200);
 const mesh=new THREE.Mesh(geo,new THREE.MeshBasicMaterial());
 const pos=geo.attributes.position.array;
 const sm={mesh,pos,nrm:geo.attributes.normal.array};
 const sc={on:true,sub:true,mirror:false,radius:45,strength:.5,tool:'draw'};
 if (mode==='empty') sc.tool='flatten';
 if (mode==='locked') sm.native={mask:{bits:new Float32Array(pos.length/3).fill(1)}};
 let undo=[];
 const deps={THREE,...profiles,document:{getElementById:()=>({hidden:true})},drawRegion:()=>null,drawSurface:(before)=>{
   const target=mesh.clone();target.geometry=geo.clone();
   target.geometry.attributes.position.array=before;return target;
 },renderer:{domElement:canvas},vp,sc,sm,th:{},camera,...brushes,hooks:{},requestAnimationFrame:f=>raf.push(f),touch:quiet,refresh:quiet,sculptStatus:quiet,hide3d:quiet,placeRing:quiet,pushUndo:(_,before)=>undo.push(before)};
 new Function(...Object.keys(deps),original)(...Object.values(deps));
 const event=(t,x)=>vp['pointer'+t]({type:'pointer'+t,clientX:x,clientY:300,altKey:false,shiftKey:false,button:0,buttons:t==='up'?0:1,pointerId:1,pressure:.5,pointerType:'pen',target:canvas,stopImmediatePropagation:quiet,preventDefault:quiet});
 function tick(){while(raf.length)raf.shift()()}
 event('down',100);
 if (mode==='gap') {
   // A missed pointer event and a re-entry occur before the next frame.
   event('move',-20);event('move',500);event('up',500);tick();
   return pos[3*20200+2];
 }
 if (mode==='many') for(let x=105;x<205;x+=5){event('move',x);tick()}
 event('move',205);
 if(mode==='slow')tick();
 event(mode==='cancel'?'cancel':'up',205);
 if(mode==='second') { event('down',500);tick();event('up',500); }
 tick();
 const z=pos.filter((x,i)=>i%3===2);
 if (mode==='empty'||mode==='locked') {
   assert.ok(!sc.dirty && !undo.length);
   return;
 }
 assert.ok(sc.dirty);
 return {pts:z.filter(x=>x).length,mid:z[20200]*1e3,firstEnd:z[20168]*1e3,undo:undo.length,previous:undo.at(-1).filter((x,i)=>i%3===2&&x).length,z};
}
const slow=trial('slow'),fast=trial('fast'),second=trial('second');
assert.deepEqual(slow.z,fast.z);
assert.ok(fast.firstEnd);
assert.equal(second.mid,0);
assert.equal(second.previous,fast.pts);
assert.equal(second.undo,2);
assert.ok(trial('cancel').pts<fast.pts);
console.log('Sculpt release and immediate follow-up OK');

assert.deepEqual(trial('many').z,slow.z);
assert.equal(trial('gap'),0);
trial('empty');trial('locked');
console.log('Sculpt: no-op, full lock, distance carry and missed surface OK');
