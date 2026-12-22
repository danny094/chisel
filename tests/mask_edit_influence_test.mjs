// SPDX-License-Identifier: AGPL-3.0-or-later
// Real Edit handlers and save serialization. Synthetic DOM, rays and API. Run from repo root.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const noop=()=>{}, json=x=>JSON.parse(JSON.stringify(x));
const equal=(a,b)=>assert.deepEqual(json(a),json(b));
const writes=[], notices=[];
const dom=()=>({
  style:{},classList:{toggle:noop},append:noop,events:{},
  addEventListener(k,f){(this.events[k]??=[]).push(f)},
  getBoundingClientRect:()=>({left:0,top:0,width:1000,height:1000}),
  dispatch(k,e){for(const f of this.events[k]||[])f(e)},
});
const window=dom(),vp=dom(),canvas=dom(),buttons={};
const $=id=>buttons[id]??=dom();
$('transformMagnet').checked=false;
const document={body:{classList:{contains:k=>k==='edit-studio'}},getElementById:$,createElement:dom,elementFromPoint:()=>canvas};
const mk={list:[],dirty:new Set(),history:new Map(),views:new Map(),saving:Promise.resolve(),selMode:'v',tool:'edit'};
class V {
  constructor(x=0,y=0,z=0){Object.assign(this,{x,y,z})}
  clone(){return new V().copy(this)}
  copy(p){return Object.assign(this,p)}
  addScaledVector(p,k){this.x+=p.x*k;this.y+=p.y*k;this.z+=p.z*k;return this}
  add(p){return this.addScaledVector(p,1)}
  sub(p){return this.addScaledVector(p,-1)}
  lerp(p,t){return this.addScaledVector(p.clone().sub(this),t)}
  multiplyScalar(s){this.x*=s;this.y*=s;this.z*=s;return this}
  dot(p){return this.x*p.x+this.y*p.y+this.z*p.z}
  cross(p){return this.copy(new V(this.y*p.z-this.z*p.y,this.z*p.x-this.x*p.z,this.x*p.y-this.y*p.x))}
  length(){return Math.hypot(this.x,this.y,this.z)}
  normalize(){return this.multiplyScalar(1/this.length())}
  distanceTo(p){return this.clone().sub(p).length()}
  distanceToSquared(p){return this.distanceTo(p)**2}
  applyAxisAngle(a,t) {
    const v=this.clone(),c=Math.cos(t);
    return this.multiplyScalar(c).addScaledVector(a.clone().cross(v),Math.sin(t)).addScaledVector(a,a.dot(v)*(1-c));
  }
  projectOnVector(p){return this.copy(p.clone().multiplyScalar(this.dot(p)))}
  project(c){return this.copy(new V(this.x*c.sign,this.y,this.z*(-c.sign)))}
}
class BufferGeometry {dispose(){} setAttribute(k,a){this[k]=a}}
const camera={sign:1,position:new V(0,0,2),near:.01,getWorldDirection:out=>out.copy(new V(0,0,-1))};
const fold={meshOn:false};
const sys={mk,window,vp,document,$,camera,fold,queueMicrotask,structuredClone,requestAnimationFrame:f=>f(),
  THREE:{Vector3:V,BufferGeometry,Float32BufferAttribute:class{constructor(a){this.array=a}},
    Plane:class{setFromNormalAndCoplanarPoint(){}},Raycaster:class{ray={origin:new V(),direction:new V()}},
    Mesh:class{raycast(ray,hits){hits.push(...this.hits(ray.ray).filter(h=>h.distance<=ray.far))}}},
  renderer:{domElement:canvas},controls:dom(),ui:{mode:'full'},root:null,paint:{},ring:{},hooks:{},maskGroup:{visible:true},
  toThree:([x,y,z])=>new V(x,z,-y),toBlender:p=>[p.x,-p.z,p.y],smoothPoint:()=>null,surfSnap:p=>({p:p.clone()}),surfaceHit:()=>null,
  maskStatus:(s)=>notices.push(s),refreshSelection:noop,updateMaskBar:noop,renderFolders:noop,clearTransformPreview:noop,
  transformPreview:noop,relaxCursor:noop,relaxStart:()=>({}),applyMirror:noop,isTyping:()=>false,closeCtx:noop,snapMark:noop,
  trackRules:noop,trackMods:noop,checkSymmetry:noop,settleSmooth:noop,reconcileMods:noop,reconcileSmooth:noop,
  modsBody:m=>({modifiers:m.modifiers||[]}),mergeEnabled:()=>false,startInset:noop,cancelCreate:noop,rayFrom:noop,raycaster:{ray:{intersectPlane:()=>sys.plane.clone()}},
  api:async(url,opt)=>{writes.push(JSON.parse(opt.body));return {id:'m1',changed:String(writes.length)}},
  AXIS:{x:new V(1),y:new V(0,0,-1),z:new V(0,1)},bvh:null,inView:()=>false, // hidden reference would block
};
const src=name=>readFileSync('chisel_mcp/viewer/js/masks/'+name+'.js','utf8').replaceAll('\r','');
function unit(name,keys,code=src(name)){
 const clean=code.replace(/^import\s+[\s\S]*?\sfrom\s+['"][^'"]+['"];$/gm,'').replace(/^export /gm,'');
 Object.assign(sys,runInNewContext('(()=>{'+clean+'\nreturn {'+keys+'}})()',sys,{filename:name}));
}
function part(name,start,end){const s=src(name);return s.slice(s.indexOf(start),s.indexOf(end,s.indexOf(start)))}
unit('editmirror','mirrorVisible,showMirror');
unit('facegroups','readGroups,groupIds,copyGroup,groupFaces');
unit('workmode','freeMesh,changingGeometry');
unit('modview','previewInput,previewOn,meshForDraw,previewReady');
unit('rulermath','numberText,mmPerUnit,draftMove,graduations,coord,pixel');
unit('rulerstate','aids,unitRatio,projectSnap,draftView');
unit('measureinput','enterNumber,clearNumber,editableMeasure');
unit('lastdepth','lastExtrusion,currentExtrusion,reviseDistance');
unit('extruderegion','extrudeInput,extrudeRegion,withMirror');
unit('draw','faceNewell',part('draw','export function faceNewell','// a face as triangles'));
unit('state','ekey,fromServer,maskById');
unit('selectpath','topology,pathsFrom,endpoints,faceLoop');
unit('selection','setElements,selectionFor,clearElements,toggleElement,pathTo,pathGesture');
unit('draw','faceTriangles',part('draw','export function faceTriangles','export function maskNormals'));
unit('edit','snapshot,restore,pushHistory,moveVertex');
unit('rigid','planeOf,rigidEnforce');
unit('formrules','rulePosition,checkShape');
unit('save','saveMask,undoMask,redoMask');
unit('cagevisibility','cageTest,filterDots');
unit('snap','pointVis',part('snap','export function pointVis',"controls.addEventListener('change'"));
unit('pick','screenOf,overPreview,pickVertex,pickEdge,pickFace,edgesOf');
unit('proportional','startInfluence,resizeInfluence,movingIndices');
unit('transformsnap','moveTransform,translating');
unit('select','selectPoint,selectEdge,selectFace,selectLoop,clearSel,updateSelection,startGrab,startScale,startRotate,modalMove,modalDown,modalKey,modalUp,cancelModal,startBox,startCircle,mergeSelected,connectSelected,deleteSelected,startExtrudeSel');
unit('input','maskActive');
unit('keys','');
function ev(x=0,y=0,o={}){return {clientX:x,clientY:y,button:0,target:canvas,preventDefault:noop,stopPropagation:noop,stopImmediatePropagation:noop,...o}}
function click(x,y,o){vp.dispatch('pointerdown',ev(x,y,o));window.dispatch('pointerup',ev(x,y,o))}
function key(key,o={}){window.dispatch('keydown',ev(0,0,{key,code:'Key'+key.toUpperCase(),...o}))}
function start(points,faces,mode) {
 sys.clearElements();mk.selPts.clear();mk.history.clear();mk.future.clear();mk.views.clear();
 const m=sys.fromServer({id:'m1',created:'0',space:true,verts:points.map(([x,y,z])=>[x,-z,y]),faces,face_groups:faces.map((_,i)=>i+1)});
 Object.assign(mk,{sel:m.id,list:[m],selMode:mode,drag:null,modal:null,xray:false,proportional:false,visDirty:false});
 const rows=process.env.TEST_EDIT_STACK || '';
 m.modifiers=Array.from(rows,(c,i)=>({type:'bevel',width:.002,segments:2,show:c==='1',edges:[[faces[0][i%faces[0].length],faces[0][(i+1)%faces[0].length]]]}));
 assert.equal(sys.previewInput(m),false);
 assert.equal(!!sys.previewInput({...m,space:false}),rows.includes('1'));
 const epoly=new Map();
 for(const id of sys.edgesOf(m).keys()){
  const [a,b]=id.split(',').map(Number);
  epoly.set(id,{a,b,line:[m.v[a],m.v[b]]});
 }
 const dot=()=>({geometry:new BufferGeometry()});
 mk.views.set(m.id,{userData:{mask:m.id,vpos:m.v,epoly,points:dot(),selPoints:dot()}});
 return m;
}
const strip=Array.from({length:6},(_,i)=>[i,i+1,i+8,i+7]);
const points=Array.from({length:14},(_,i)=>[(i%7-3)*.2,i<7?-.1:.1,0]);
const m=start([...points,[.8,-.3,0],[.9,-.1,0],[-.9,.3,0],[-.7,.3,0],[-.7,.5,0],[-.9,.5,0]],
 [...strip,[6,14,15],[16,17,18,19]],'f');
const chosen=()=>[...sys.selectionFor(m).selected];
for(const mods of [{ctrlKey:true},{metaKey:true},{ctrlKey:true,shiftKey:true},{metaKey:true,shiftKey:true}]){
 click(250,500);click(750,500,mods);equal(chosen(),[0,1,2,3,4,5]);
 click(886,590,mods);equal(chosen(),[0,1,2,3,4,5]);
 click(100,300,mods);equal(chosen(),[0,1,2,3,4,5]);
}
click(250,500);click(750,500,{shiftKey:true});equal(chosen(),[0,5]);
// Stale or ambiguous preview-only coverage never substitutes a result ID.
const userData = mk.views.get(m.id).userData;
userData.preview={v:[new V(.4,.6,0),new V(.6,.6,0),new V(.5,.4,0)],faces:[[0,1,2]]};
assert.equal(sys.overPreview(ev(750,240),m),true);
click(750,240);equal(chosen(),[0,5]);
userData.preview=null;
console.log('PATH OK: face clicks, Shift, Ctrl, Cmd, Ctrl/Cmd+Shift, island, corner');

for (const mode of ['v','e']) {
 mk.selMode=mode;
 const x=mode==='v'?200:250;
 const ids=Array.from({length:6},(_,i)=>mode==='v'?i:i+','+(i+1));
 for (const mods of [{ctrlKey:true},{metaKey:true},{ctrlKey:true,shiftKey:true},{metaKey:true,shiftKey:true}]) {
  sys.clearSel();
  click(x,550);click(x+500,550,mods);
  equal(chosen(),ids);
  click(mode==='v'?50:100,350,mods);
  equal(chosen(),ids);
  assert.match(notices.at(-1),/Kein zusammenhängender Pfad/);
 }
 sys.clearSel();click(x,550);click(x+500,550,{shiftKey:true});equal(chosen(),[ids[0],ids[5]]);
}
console.log('VERTEX + EDGE PATH OK: Ctrl, Cmd, Ctrl/Cmd+Shift, Shift only, disconnected island');

// Sixteen edges around an annulus. Each modifier-click extends the previous leg.
const ringPoints=Array.from({length:32},(_,i)=>{
 const t=i*Math.PI/8,r=i<16?.7:.4;
 return [r*Math.cos(t),r*Math.sin(t),0];
});
const ringMask=start(ringPoints,Array.from({length:16},(_,i)=>[i,(i+1)%16,(i+1)%16+16,i+16]),'e');
function ringClick(i,mods) {
 const a=ringPoints[i],b=ringPoints[(i+1)%16];
 click(500+(a[0]+b[0])*250,500-(a[1]+b[1])*250,mods);
}
for(const mods of [{ctrlKey:true},{metaKey:true}]) {
 ringClick(0);ringClick(5,mods);ringClick(8,mods);ringClick(11,mods);
 const s=sys.selectionFor(ringMask);
 equal([...s.selected],Array.from({length:12},(_,i)=>i+','+(i+1)));
 assert.equal(s.anchor,'11,12');
 ringClick(2);equal([...sys.selectionFor(ringMask).selected],['2,3']);
}
console.log('EDGE CHAIN OK: previous legs survive the halfway point, plain click resets');

sys.plane=new V();
// Point and face paths must survive the same closed-ring midpoint.
for (const mode of ['v','f','e']) {
 mk.selMode=mode;
 const id=i=>mode==='e'?sys.ekey(i,(i+1)%16):i;
 const aim=(i,mods)=>{
  const a=ringPoints[i], b=ringPoints[(i+1)%16];
  const p=mode==='v'?a:a.map((x,j)=>(x+b[j])*.5*(mode==='f'?.8:1));
  click(500+500*p[0],500-500*p[1],mods);
 };
 for (const mods of [{ctrlKey:true},{metaKey:true}]) {
  aim(0);
  for(let i=1;i<=16;i++) {
   aim(i%16,mods);
   const s=sys.selectionFor(ringMask);
   equal([...s.selected],Array.from({length:Math.min(i+1,16)},(_,k)=>id(k)));
   assert.equal(s.anchor,id(i%16));
  }
  aim(6);aim(9,{shiftKey:true});equal([...sys.selectionFor(ringMask).selected],[id(6),id(9)]);
 }
 if(mode==='f')click(775,500,{altKey:true});else ringClick(0,{altKey:true});
 const sel=sys.selectionFor(ringMask);
 equal([...sel.selected].sort(),Array.from({length:16},(_,k)=>id(k)).sort());
 assert.equal(mk.selPts.size,mode==='f'?32:16);
}
const mixed=[[0,1,4,3],[1,2,5,4],[2,6,5],[5,6,8,7]];
const around=(a,b)=>[...sys.faceLoop(mixed,sys.edgesOf({faces:mixed}),a,b)];
equal(around(1,4),[0,1]);equal(around(2,5),[1,0]);
mixed.push([1,4,8,9]);equal(around(1,4),[]);
console.log('RING OK: Ctrl/Cmd full circuit, Shift, restart, Alt quad strip, triangle and nonmanifold stops');

// Back quad is entirely covered. Its dot and an edge still have unique screen positions.
const plates=start([[-.6,-.6,.2],[.6,-.6,.2],[.6,.6,.2],[-.6,.6,.2],
  [-.2,-.3,-.2],[-.2,.3,-.2],[.4,.3,-.2],[.4,-.3,-.2]],[[0,1,2,3],[4,5,6,7]],'f');
const data=mk.views.get(plates.id).userData;
data.faceCenters=[new V(0,0,.2),new V(.1,0,-.2)];
data.cageVisible=p=>p.z>0;
const rear=ev(550,500);
assert.equal(sys.pickFace(rear,plates),0);
assert.equal(sys.pickEdge(ev(400,500),plates),null);
fold.meshOn=true;
key('z',{altKey:true});
click(550,500);equal([...sys.selectionFor(plates).selected],[1]);
click(500,500);equal([...sys.selectionFor(plates).selected],[0]);
sys.clearSel();
key('b');vp.dispatch('pointerdown',ev(480,490));window.dispatch('pointerup',ev(570,510));
equal([...sys.selectionFor(plates).selected],[0,1]);
mk.selMode='e';
click(400,500);equal([...sys.selectionFor(plates).selected],['4,5']);
key('z',{altKey:true});assert.equal(sys.pickEdge(ev(400,500),plates),null);
fold.meshOn=false;mk.selMode='f';assert.equal(sys.pickFace(rear,plates),0);
function rectangle(x,y,x1,y1,mods={}) {
 key('b'); vp.dispatch('pointerdown',ev(x,y,mods)); window.dispatch('pointerup',ev(x1,y1,mods));
}
rectangle(480,490,570,510);equal([...sys.selectionFor(plates).selected],[0]);
mk.selMode='e';rectangle(180,480,420,520);equal([...sys.selectionFor(plates).selected],['0,3']);
rectangle(780,480,820,520,{shiftKey:true});equal([...sys.selectionFor(plates).selected],['0,3','1,2']);
key('z',{altKey:true});rectangle(390,480,410,520);equal([...sys.selectionFor(plates).selected],['4,5']);
key('z',{altKey:true});
assert.equal(writes.length,0);
console.log('X-RAY OK: covered face, edge, box, reference, restore, no writes');

function occlusion(accelerated){
 // Triangulated parallel patches. Nearest sheet intersection at z = +/-0.3.
 const q=start([[-.6,-.6,.3],[.6,-.6,.3],[.6,.6,.3],[-.6,.6,.3],
  [-.6,-.6,-.3],[.6,-.6,-.3],[.6,.6,-.3],[-.6,.6,-.3],[.1,.1,-.3],[.1,.1,.3]],
 [[0,1,9],[1,2,9],[2,3,9],[3,0,9],[5,4,8],[6,5,8],[7,6,8],[4,7,8]],'v');
 const view=mk.views.get(q.id), data=view.userData;
 const hits=ray=>[.3,-.3].map(z=>(z-ray.origin.z)/ray.direction.z)
  .filter(t=>t>0 && Math.abs(ray.origin.x+t*ray.direction.x)<=.600001 && Math.abs(ray.origin.y+t*ray.direction.y)<=.600001)
  .sort((a,b)=>a-b).map(distance=>({distance}));
 sys.bvh=accelerated?{MeshBVH:class{raycastFirst(ray){return hits(ray)[0]}}}:null;
 data.cageVisible=sys.cageTest({geometry:{index:{count:240}},material:{side:0},hits});
 for(const sign of [1,-1])for(const x of [0,.25]){
  camera.sign=sign;camera.position=new V(x,0,2*sign);sys.pointVis(view);
  const show=sign===1?9:8, hide=sign===1?8:9;
  const at=ev(500+sign*50,450);
  assert.ok(data.vis[show]&&!data.vis[hide]);
  assert.equal(sys.pickVertex(at,q),show);
  window.dispatch('pointermove',at);assert.equal(mk.hover.i,show);
  mk.selPts.clear();key('b');vp.dispatch('pointerdown',ev(at.clientX-8,440));window.dispatch('pointerup',ev(at.clientX+8,460));
  equal([...mk.selPts],[show]);
  key('z',{altKey:true});sys.pointVis(view);assert.ok(data.vis.every(Boolean));
  mk.selPts.clear();key('c');vp.dispatch('pointerdown',at);key('Enter');equal([...mk.selPts],[8,9]);
  $('editXray').dispatch('click',{});sys.pointVis(view);assert.equal(data.vis[hide],false);
 }
 camera.sign=1;camera.position=new V(0,0,2);
}
occlusion(false);occlusion(true);
console.log('VIS OK: front, oblique, rear, X-Ray, hover, box and circle (stubbed ray hits)');
const p=[],f=[];
for(let row=-2;row<=2;row++){
 for(const [x,z] of [[-.2,.2],[.2,.2],[.2,-.2],[-.2,-.2]]) p.push([x,row*.1,z]);
 if(row<2) for(let j=0;j<4;j++) {
   const a=(row+2)*4+j,b=(row+2)*4+(j+1)%4;
   f.push([a,b,b+4,a+4]);
 }
}
p.push([-.199,.001,.199],[-.199,.002,.199],[-.198,.001,.199]);f.push([20,21,22]);
const ring=start(p,f,'e');
const coords=()=>ring.v.map(v=>[v.x,v.y,v.z]);
const loop=()=>{
 click(500,500,{altKey:true});
 equal([...sys.selectionFor(ring).selected].sort(),['10,11','8,11','8,9','9,10']);
 equal([...mk.selPts].sort((a,b)=>a-b),[8,9,10,11]);
};
function move(x){window.dispatch('pointermove',ev(x,500))}
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-9,x+' != '+y);
const changed=()=>coords().flatMap((a,i)=>a.some((v,k)=>Math.abs(v-p[i][k])>1e-9)?[i]:[]);
ring.object_origin=[.013,.025,.003];
loop();move(700);key('r');window.dispatch('pointermove',ev(500,700));
near(mk.modal.angle,Math.PI/2);equal(changed(),[8,9,10,11]);
key('Escape');equal(coords(),p);assert.equal(writes.length,0);
for (const axis of ['x','y','z']) {
 loop();move(700);key('r');key(axis);key('3');key('0');near(mk.modal.angle,Math.PI/6);
 equal(changed(),[8,9,10,11]);key('Enter');await mk.saving;
 equal(writes.at(-1).object_origin,[.013,.025,.003]);
 equal(writes.at(-1).verts,coords().map(([x,y,z])=>[x,-z,y]));
 key('z',{ctrlKey:true});await mk.saving;equal(coords(),p);
}
loop();move(700);key('r');key('z');
for(const [k,code] of [['-','Subtract'],['End','1'],['ArrowUp','8'],['Insert','0'],['Delete','Decimal'],['Clear','5']])
 key(k,{code:'Numpad'+code,location:3});
near(mk.modal.angle,-180.5*Math.PI/180);
key('Escape');equal(coords(),p);
loop();move(700);key('r');key('x');key('1');key(',');key('5');
near(mk.modal.angle,Math.PI/120);
key('Enter',{code:'NumpadEnter',location:3});await mk.saving;
assert.equal(mk.modal,null);key('z',{ctrlKey:true});await mk.saving;equal(coords(),p);
console.log('ROTATE OK: pointer, Esc, R X/Y/Z 30, saved selected ring and pivot, undo');
unit('axis','depthAxis,axisMove');
unit('planecarry','carriedPoints');
Object.assign(sys.raycaster.ray,{origin:new V(0,0,2),direction:new V(0,0,-1)});
ring.form_rules={free:[0],planes:[],lines:[]};
loop();move(700);key('s');key('2');near(ring.v[8].x,-.4);
equal(changed(),[8,9,10,11]);key('Escape');equal(coords(),p);
const md={m:ring,kind:'scale',idx:[8,9,10,11]};
assert.ok(sys.editableMeasure(md));
const grab={...md,kind:'grab',axis:'x'};
assert.ok(sys.editableMeasure(grab));
assert.ok(sys.editableMeasure({...grab,axis:null},true));
assert.equal(sys.editableMeasure({...grab,axis:null}),false);
assert.equal(sys.editableMeasure({...md,kind:'extrude',axis:'x'}),false);
{
 const count=writes.length,depth=mk.history.get(ring.id)?.length;
 loop();sys.plane=new V();move(700);key('g');key('x');key('0');key('Enter');await mk.saving;
 assert.ok(!mk.modal);equal(coords(),p);assert.equal(writes.length,count);
 assert.equal(mk.history.get(ring.id)?.length,depth);
 loop();move(700);key('g');key('x');key('-');key('7');
 equal(changed(),[8,9,10,11]);near(ring.v[8].x,p[8][0]-.007);
 key('Escape');equal(coords(),p);assert.equal(writes.length,count);
}
assert.equal(sys.editableMeasure({...md,m:{...ring,space:false}}),false);
ring.form_rules={free:[0],planes:[[1]],lines:[[0,4]]};
assert.equal(sys.editableMeasure(grab),false);
assert.equal(sys.editableMeasure(grab,true),false);
assert.ok(sys.editableMeasure(md));
for (const extra of [{idx:[0,4]},{idx:[1,2]},{influence:{}}])
 assert.equal(sys.editableMeasure({...md,...extra}),false);
ring.form_rules=null;
loop();move(700);key('s');move(600);
equal(changed(),[8,9,10,11]);near(ring.v[8].x,-.1);near(ring.v[8].z,.1);
key('x');near(ring.v[8].z,.2);near(ring.v[8].x,-.1);
key('Escape');equal(coords(),p);assert.equal(writes.length,8);
move(700);key('s');move(600);key('Enter');await mk.saving;
const normal=coords();equal(writes.at(-1).verts,normal.map(([x,y,z])=>[x,-z,y]));
key('z',{ctrlKey:true});await mk.saving;equal(coords(),p);
key('y',{ctrlKey:true});await mk.saving;equal(coords(),normal);
key('z',{ctrlKey:true});await mk.saving;
loop();key('o');assert.equal(mk.proportional,true);
move(700);key('s');move(600);
near(ring.v[8].x,-.1);near(ring.v[4].x,-.15);near(ring.v[0].x,-.2);
equal(changed(),Array.from({length:12},(_,i)=>i+4));
let consumed=false;
vp.dispatch('wheel',ev(600,500,{deltaY:-110,preventDefault(){consumed=true}}));
assert.ok(consumed && ring.v[0].x>-.2);equal(coords().slice(20),p.slice(20));
for(let i=0;i<6;i++)key('-');
equal(changed(),[8,9,10,11]);key('Escape');equal(coords(),p);
move(700);key('s');for(let i=0;i<5;i++)key('+');move(600);key('Enter');await mk.saving;
const soft=coords();assert.ok(soft[4][0]>-.2 && soft[4][0]<-.1);equal(soft.slice(20),p.slice(20));
equal(sys.fromServer({...writes.at(-1),space:true}).v,ring.v);
key('z',{ctrlKey:true});await mk.saving;equal(coords(),p);
key('y',{ctrlKey:true});await mk.saving;equal(coords(),soft);
key('z',{ctrlKey:true});await mk.saving;
loop();sys.plane=new V();move(700);key('g');sys.plane.x=.03;move(730);
near(ring.v[8].x,-.17);assert.ok(ring.v[4].x>-.2 && ring.v[4].x<-.17);
equal(coords().slice(20),p.slice(20));key('Escape');equal(coords(),p);
console.log('TRANSFORM OK: Alt loop, S factor .5, X, G, O, wheel, shrink, island, Esc, save + undo/redo',soft[4],soft[8]);
const influenceWrites=writes.slice();
// Exercise the real key handler, transform, serialization and invalidation.
mk.proportional=false;
const board=start([[-.05,-.05,0],[.05,-.05,0],[.05,.05,0],[-.05,.05,0]],[[0,1,2,3]],'f');
sys.setElements(board,[0],0);
const tap=s=>[...s].forEach(k=>key(k,{code:/\d/.test(k)?'Digit'+k:k}));
sys.plane=new V();
const baseline=writes.length;
let insetCalled=false;
sys.startInset=()=>{insetCalled=true};sys.setTool=t=>{mk.tool=t};
key('i');assert.ok(insetCalled);
key('k');assert.equal(mk.tool,'knife');key('Escape');assert.equal(mk.tool,'edit');
key('e');key('-');tap('5');near(board.v[4].z,-.005);key('Escape');
key('e');tap('12');move(960);near(board.v[4].z,.012);key('Escape');
assert.equal(board.v.length,4);assert.equal(writes.length,baseline);
equal([...sys.selectionFor(board).selected],[0]);
key('e');tap('11,8');move(110);near(board.v[4].z,.0118);key('Enter');await mk.saving;
const last=sys.currentExtrusion(mk,board);
assert.ok(last);assert.ok(sys.reviseDistance(mk,board,last,12));sys.saveMask(board);await mk.saving;
near(writes.at(-1).verts[4][1],-.012);
const numericOutput=writes.at(-1);
equal(numericOutput.modifiers,board.modifiers);
assert.equal(writes.at(-1).faces.length,5);assert.equal(mk.history.get(board.id).length,1);
key('g');key('x');tap('7.5');move(27);near(board.v[4].x,-.0425);key('Escape');
near(board.v[4].x,-.05);key('s');tap('1,2');move(876);near(board.v[4].x,-.06);key('Enter');await mk.saving;
assert.equal(sys.currentExtrusion(mk,board),null);assert.equal(sys.reviseDistance(mk,board,last,18),false);
key('z',{ctrlKey:true});await mk.saving;near(board.v[4].x,-.05);near(board.v[4].z,.012);
key('z',{ctrlKey:true});await mk.saving;assert.equal(board.v.length,4);
key('y',{ctrlKey:true});await mk.saving;near(board.v[4].z,.012);
console.log('NUMERIC OK: E Escape, 11.8 to 12, G X 7.5, S 1.2, revision expiry, undo/redo');

// Drive the same field adapters as the temporary action row (no DOM focus in this fixture).
{
unit('components','components,componentOffset,axes,displacement');
unit('quicktools','hasQuickTool,quickTool');
const patch=start([[-.07,-.02,.006],[.04,-.02,.006],[.055,.045,.006],[-.05,.045,.006]],[[0,1,2,3]],'f');
sys.setElements(patch,[0],0);
const points=()=>patch.v.map(p=>[p.x,p.y,p.z]);
const orig=points(), countBefore=writes.length;
const typed=(op,order,values)=>{
  key(op);
  const fields=sys.quickTool(mk.modal).fields;
  for(const i of order) fields[i].write(values[i]);
  const result=points();
  key('Escape');
  equal(orig,points());
  return result;
};
const rotation=[13.25,-22,89.86];
const a1=typed('r',[0,1,2],rotation);
equal(a1,typed('r',[2,1,0],rotation));
assert.notDeepEqual(a1,typed('r',[0,1,2],[13.25,-22,90]));
const shifted=typed('g',[2,0,1],[25,-4,11.8]);
const resized=typed('s',[1,2,0],[1.25,.8,2]);
for(let k=0;k<3;k++) {
  const mid=orig.reduce((v,a)=>v+a[k]/4,0);
  orig.forEach((p,i)=>{
    near(shifted[i][k]-p[k],[.025,.0118,.004][k]);
    near(resized[i][k],mid+(p[k]-mid)*[1.25,2,.8][k]);
  });
}
assert.equal(writes.length,countBefore);
key('r');
const fields=sys.quickTool(mk.modal).fields;
fields.forEach((f,i)=>f.write(rotation[i]));
mk.modal.invalidField=true;
key('Enter');assert.ok(mk.modal);assert.equal(writes.length,countBefore);
mk.modal.invalidField=false;
key('Enter');await mk.saving;
equal(a1,points());assert.equal(mk.history.get(patch.id).length,1);
key('z',{ctrlKey:true});await mk.saving;equal(orig,points());
key('y',{ctrlKey:true});await mk.saving;equal(a1,points());
console.log('QUICK XYZ OK: fixed order, signed mm, 89.86 vs 90, scaling, invalid Enter, cancel, undo, redo');
}

// Shared ring planner, knife cutter, selection, transaction and G/G G.
// Replace the ray hit and line drawing only. A toolbar activation ignores old hover.
{
  unit('edit','addOnEdge,hasEdge,splitFace');
  unit('draw','edgePoint',part('draw','export function edgePoint','export function draped'));
  unit('knife','ringCrossings,applyCut',part('knife','export function ringCrossings','export function knifePreview'));
  unit('loopcut','startLoopCut,loopMove,loopConfirm,loopCancel,loopKey',
    src('loopcut').replace(/function drawRing\(md\) \{[\s\S]*?function say/,'function drawRing(md){} function say'));
  sys.performance=performance;
  sys.setSelMode=s=>{sys.clearElements();mk.selMode=s};
  sys.maskNormals=noop;
  sys.pickEdge=e=>e.hit;
  const faces=[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
  for (const shelf of [true,false]) {
    const block=start([-.1,.1].flatMap(z=>[[-.1,-.1,z],[.1,-.1,z],[.1,.1,z],[-.1,.1,z]]),json(faces),'f');
    const before=writes.length;
    const hit=ev(500,400,{hit:{a:0,b:1}});
    mk.mouse=hit;
    sys.startLoopCut(true);assert.equal(mk.modal.ring,null);
    sys.loopMove(ev(2,3));key('Enter');
    sys.startLoopCut(true);sys.loopMove(hit);key('Escape');
    equal(block.faces,faces);assert.equal(writes.length,before);
    if(shelf){sys.startLoopCut(true);assert.equal(mk.modal.ring,null);sys.loopMove(hit)}
    else key('r',{ctrlKey:true});
    assert.equal(mk.modal.ring.pairFaces.length,4);
    key('Enter');await mk.saving;
    equal([block.v.length,sys.edgesOf(block).size,block.faces.length],[12,20,10]);
    const cuts=[...sys.selectionFor(block).selected];
    assert.equal(cuts.length,4);
    for(const id of cuts)assert.ok(sys.edgesOf(block).has(id)&&id.split(',').every(i=>+i>=8));
    const groups=sys.groupIds(block);
    block.faces.forEach((f,i)=>assert.ok(f.filter(n=>n<8).every(n=>faces[groups[i]-1].includes(n))));
    assert.equal(writes.length,before+1);
    equal(writes.at(-1).face_groups,groups);
    const old=block.v.map(v=>v.clone());
    key('g');sys.quickTool(mk.modal).fields[0].write(5);
    block.v.forEach((p,i)=>near(p.x-old[i].x,i>=8?.005:0));
    key('Escape');key('g');key('g');
    assert.equal(mk.modal.kind,'slide');
    equal([...mk.selPts].sort((a,b)=>a-b),[8,9,10,11]);
    key('Escape');
    if(process.argv.includes('--ring-save')) console.log(JSON.stringify(writes.at(-1)));
  }
  console.log('CUT OK: no stale hover, cancel, Ctrl+R, 12/20/10, groups, 4 edges, G + G G');
}

// G in a true axis view, using the same selection, key, move, save and history handlers.
// Blender X/Z/-Y in the viewer. The idle vertex 4 coincides with 0 only after snap.
{
 const pts=[[20,12,4],[24,-16,-2],[28,21,-1],[60,-13,-7],[-8,12,4],[-18,14,5],[-15,-2,4]]
   .map(p=>p.map(t=>t/1000));
 const model=start(pts,[[0,1,3,2],[4,5,6]],'f');
 sys.setElements(model,[0],0);
 Object.assign(sys.aids,{rulers:true,guideSnap:true,gridSnap:true,unit:'cm'});
 sys.draftView.axes=[{key:'x',scale:5,lines:[12]},{key:'z',scale:-5,lines:[]}];
 sys.mergeEnabled=()=>true;
 sys.mergePlan=()=>{throw Error('unexpected weld')};
 const n=writes.length;
 function dragToGuide(){
   sys.plane=new V();move(510);key('g');sys.plane=new V(-.027,.007,.004);move(375);
   assert.equal(mk.modal.draftHit?.kind,'guide');
   near(sys.quickTool(mk.modal).fields[0].value(),-2.8);
   model.v.forEach((p,i)=>{
     near(p.x,pts[i][0]-(i<4?.028:0));near(p.y,pts[i][1]);near(p.z,pts[i][2]);
   });
 }
 dragToGuide();key('Escape');assert.equal(writes.length,n);
 model.v.forEach((p,i)=>near(p.x,pts[i][0]));
 dragToGuide();key('Enter');await mk.saving;
 const result=writes.at(-1);
 assert.equal(writes.length,n+1);assert.equal(result.verts.length,7);
 equal(result.face_groups,[1,2]);equal(result.faces,[[0,1,3,2],[4,5,6]]);
 equal(result.verts.slice(0,4).map(p=>Math.round(p[0]*1000)),[-8,-4,0,32]);
 equal(result.verts[0],result.verts[4]);
 equal(sys.fromServer({...result,space:true}).v,model.v);
 key('z',{ctrlKey:true});await mk.saving;model.v.forEach((p,i)=>near(p.x,pts[i][0]));
 key('y',{ctrlKey:true});await mk.saving;equal(writes.at(-1).verts,result.verts);
 if(process.argv.includes('--ruler'))console.log(JSON.stringify(result));
 console.log('GUIDE OK: G, bbox, 7 vertices incl. coincidence, groups, cancel, save, undo/redo');
}

if(process.argv.includes('--json')) console.log(JSON.stringify(influenceWrites));
if(process.argv.includes('--numeric')) console.log(JSON.stringify(numericOutput));
