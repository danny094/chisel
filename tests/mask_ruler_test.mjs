// SPDX-License-Identifier: AGPL-3.0-or-later
// node tests/mask_ruler_test.mjs — actual packaged math, Three and camera module.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as THREE from '../chisel_mcp/viewer/vendor/three/build/three.module.min.js';
import {graduations, coord, pixel, numberText, pointMM, draftMove} from '../chisel_mcp/viewer/js/masks/rulermath.js';
import {projectSnap, aids, draftView} from '../chisel_mcp/viewer/js/masks/rulerstate.js';
const read=name=>readFileSync('chisel_mcp/viewer/js/'+name+'.js','utf8').replaceAll('\r','');
const clean=s=>s.replace(/^import .*$/gm,'').replace(/^export /gm,'');
const V=THREE.Vector3;
const camera=new THREE.PerspectiveCamera(40,1,.001,500);
const controls={target:new V(),addEventListener(name,callback){this[name]=callback}};
const ctx={THREE,camera,controls,root:null,setPullScale(){},raycaster:new THREE.Raycaster(),ndc:new THREE.Vector2()};
const api=runInNewContext('(()=>{'+clean(read('viewortho'))+';return {draftProjection,enterOrtho,leaveOrtho}})()',ctx);
const ray=read('masks/surface').split('export function rayFrom(e) {')[1].split('\n}')[0];
const cast=runInNewContext('(x,y)=>{ndc.set(x,y);'+ray.slice(ray.indexOf('const normal='))+';return raycaster.ray}',ctx);
const length=s=>s.length*8; // deterministic, deliberately wide; browser uses measureText
let error=0,rays=0;
for (const [dir,keys] of [[[0,0,1],'xz'],[[1,0,0],'yz'],[[0,1,.0005],'xy'],[[-1,0,0],'yz'],[[0,0,-1],'xz']]){
 const normal=new V(...dir).normalize();
 controls.target.set(0,0,0);
 camera.position.copy(normal);
 api.enterOrtho(normal);
 for(const w of [1440,730,552])for(const pan of [0,.026,-.015])for(const scale of [.22,.559,.56,1.119,1.12,2.799,2.8,5.59,5.6,11.2,28,56]){
   const h=518;
   const d=h/(2000*scale*Math.tan(Math.PI/360));
   controls.target.set(pan,pan*1.3,-pan*.5);
   camera.aspect=w/h;camera.position.copy(controls.target).addScaledVector(normal,d);
   camera.lookAt(controls.target);camera.updateMatrixWorld();
   controls.change();
   const pose=api.draftProjection(true);
   assert.equal(pose.dirs.map(x=>x[0]).join(''),keys);
   const axes=pose.dirs.map(([key,sign,start],i)=>{
     const px=sign*(i?-1:1)*h*pose.perMetre/1000;
     return {key,scale:px,zero:(i?h:w)/2-1000*start*px,lo:i?80:44,hi:i?h:w,vertical:!!i};
   });
   for(const p of [new V(.012,.068,-.012),new V(-.032,.015,.018),new V(0,0,0)]){
     const q=p.clone().project(camera);
     const screen=[(q.x+1)*w/2,(1-q.y)*h/2];
     axes.forEach((a,i)=>{error=Math.max(error,Math.abs(screen[i]-pixel(a,pointMM(p,a.key))))});
     const line=cast(q.x,q.y);
     rays=Math.max(rays,line.distanceToPoint(p));
   }
   for(const a of axes)for(const unit of ['mm','cm','m']){
     const result=graduations(a,unit,length);
     assert.ok(result.spacing>=result.minimum-1e-6);
     let end=a.lo;
     for(const t of result.ticks.sort((l,r)=>l.at-r.at)){
       assert.ok(Math.abs(coord(a,t.at)-t.value)<1e-7);
       if(!t.label)continue;
       const half=a.vertical&&length(t.label)<=31?10:length(t.label)/2;
       assert.ok(t.at-half>=end && t.at+half<=a.hi);
       end=t.at+half;
     }
   }
 }
 assert.equal(api.draftProjection(false),null);
 assert.equal(camera.userData.draftNormal,undefined);
 api.leaveOrtho();assert.equal(api.draftProjection(true),null);
}
assert.ok(error<1e-7 && rays<1e-8,JSON.stringify({error,rays}));
console.log('Max error (CSS px, picking metres)',error,rays);
for(const [at,next,old] of [[.56,100,200],[1.12,50,100],[2.8,20,50],[5.6,10,20],[11.2,5,10],[28,2,5],[56,1,2]]){
 for(const px of [at-.001,at,at+.001,at,at-.001]){
  const r=graduations({scale:px,zero:365,lo:44,hi:730},'mm',s=>s.length*7);
  assert.equal(r.step,px<at?old:next);
  assert.ok(r.ticks.some(t=>t.label==='0') && r.ticks.some(t=>t.label.startsWith('−')));
 }
}
const orig=[20,24,28,60].map((x,i)=>new V(x/1000,.001*i,-.002*i));
const axes=[{key:'x',scale:5,lines:[12]},{key:'z',scale:-5,lines:[]}];
const delta=new V(-.027,.006,.003);
Object.assign(aids,{gridSnap:true,guideSnap:true,pitch:5,rulers:true});
for(const [unit,text] of [['mm','5'],['cm','0,5'],['m','0,005']]){
 aids.unit=unit;
 assert.equal(numberText(5,unit),text);
 const hit=draftMove(orig,delta,axes,null,aids);
 assert.deepEqual(hit.values,{x:-.028});
 assert.equal(draftMove(orig,delta,axes,'y',aids),null);
 assert.equal(draftMove(orig,delta,axes,null,{...aids,rulers:false}).values.x,-.025);
 assert.equal(draftMove(orig,new V(-.025,0,0),axes,null,aids).kind,'grid');
}
const md={m:{space:true,grouped:true},kind:'grab',idx:[0,1,2,3],orig};
assert.equal(projectSnap(md,delta),null);
draftView.axes=axes;
for(const opt of [{m:{space:false}},{exact:0},{kind:'extrude'},{xyz:[0,0,0]},{fixed:i=>i===1}])
 assert.equal(projectSnap({...md,...opt},delta),null);
console.log('RULERS OK: five orientations, pan/zoom, bounds, major transitions both ways, pitch, units, scope');

// Exercise the real controller and painter with a recording canvas, including
// CSS pixels vs Retina, guide movement, orthographic pause and scope changes.
{
 const nodes=new Map(),events={},text=[],classes=new Set();
 const make=()=>({
  style:{setProperty(){},removeProperty(){}},dataset:{},classList:{toggle(n,on){if(on)classes.add(n);else classes.delete(n)}},
  children:[],append(node){this.children.push(node)},replaceChildren(){this.children=[]},
  getBoundingClientRect(){return {left:0,top:0,bottom:45}},
  blur(){},setPointerCapture(i){this.id=i},hasPointerCapture(i){return this.id===i},releasePointerCapture(){this.id=null},
 });
 const $=id=>{if(!nodes.has(id))nodes.set(id,make());return nodes.get(id)};
 const canvas=$('draftScale');
 const noop=()=>{};
 const ctx={measureText:s=>({width:length(s)}),save:noop,restore:noop,clearRect:()=>text.splice(0),setTransform:noop,
  fillRect:noop,rotate:noop,translate:noop,fillText:(s,x,y)=>text.push([s,x,y])};
 canvas.getContext=()=>ctx;
 let pose={key:'y1',perMetre:10,dirs:[['x',1,0],['z',1,0]]};
 const vp={...make(),clientWidth:730,clientHeight:500},ui={state:{reference_scope:'one'}};
 const mock={vp,ui,$,aids:{unit:'mm',pitch:5},mmPerUnit:{mm:1,cm:10,m:1000},draftView:{},coord,pixel,numberText,graduations,
  hooks:{},grid:{},mk:{},draftProjection:b=>b&&pose,isOrtho:()=>!!pose,
  document:{body:{dataset:{meshMode:'edit'}},createElement:make},
  window:{chiselT:s=>s,devicePixelRatio:2,addEventListener:(k,f)=>events[k]=f}};
 const step=runInNewContext('(()=>{'+clean(read('masks/rulerpaint'))+';'+clean(read('masks/rulers'))+';return stepRulers})()',mock);
 const change=(id,value)=>{const el=$(id);el[typeof value==='boolean'?'checked':'value']=value;el.onchange();step()};
 const event=(clientX,clientY)=>({button:0,pointerId:2,clientX,clientY,preventDefault:noop,stopPropagation:noop,stopImmediatePropagation:noop});
 const drag=(node,x,y,ex,ey,cancel=false)=>{
  node.onpointerdown(event(x,y));node.onpointermove(event(ex,ey));step();
  if(cancel)events.keydown({...event(ex,ey),key:'Escape'});
  node.onpointerup(event(ex,ey));step();
 };
 step();assert.ok($('draftLayer').hidden);
 change('showRulers',true);change('showGrid',true);change('rulerSnap',true);
 assert.equal(canvas.width,1460);assert.equal(text.filter(t=>t[0]==='0').length,2);
 drag($('rulerLeft'),16,210,425,210);
 drag($('rulerTop'),360,65,360,140);
 const values=()=>JSON.stringify(mock.draftView.axes.map(a=>a.lines));
 assert.equal(values(),'[[12],[22]]');
 assert.ok(text.some(t=>t[0]==='X 12 mm'));
 change('rulerUnit','cm');assert.equal($('gridPitch').value,'0,5');
 change('rulerUnit','m');assert.equal($('gridPitch').value,'0,005');
 assert.equal(mock.aids.pitch,5);
 const old=pose;pose=null;step();assert.equal(mock.draftView.axes,null);
 pose={...old,key:'x1',dirs:[['y',1,0],['z',1,0]]};step();assert.equal(values(),'[[],[]]');
 pose=old;pose.dirs[0][2]=.01;pose.perMetre=20;vp.clientWidth=1080;step();
 assert.equal(values(),'[[12],[22]]');
 const handle=()=>$('rulerHandles').children[0];
 assert.equal(handle().style.left,'554px');
 drag(handle(),560,85,640,85,true);assert.equal(values(),'[[12],[22]]');
 drag(handle(),560,85,640,85);assert.equal(values(),'[[20],[22]]');
 drag(handle(),640,85,12,85);assert.equal(values(),'[[],[22]]');
 change('showRulers',false);assert.equal($('rulerHandles').hidden,true);
 change('showRulers',true);ui.state.reference_scope='two';step();assert.equal(values(),'[[],[]]');
 console.log('HANDLERS OK: 730 CSS px at 2x, negative/zero, both rulers, drag/ESC/delete, unit, pause, axis, zoom, resize, change project');
}
