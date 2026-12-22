// SPDX-License-Identifier: AGPL-3.0-or-later
// Actual viewer selection, geometry, history and save handlers. No WebGL or network.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const src=name=>readFileSync('chisel_mcp/viewer/js/masks/'+name+'.js','utf8').replaceAll('\r','');
const noop=()=>{};
class Vec {
 normalize(){return this.multiplyScalar(1/Math.hypot(this.x,this.y,this.z))}
 constructor(x=0,y=0,z=0){Object.assign(this,{x,y,z})}
 distanceToSquared(v){return (v.x-this.x)**2+(v.y-this.y)**2+(v.z-this.z)**2}
 clone(){return new Vec(this.x,this.y,this.z)}
 add(v){this.x+=v.x;this.y+=v.y;this.z+=v.z;return this}
 multiplyScalar(s){this.x*=s;this.y*=s;this.z*=s;return this}
 copy(v){return Object.assign(this,v)}
}
const dom={addEventListener:noop,getElementById:()=>({})}
const mk={tool:'edit',dirty:new Set(),history:new Map(),saving:Promise.resolve(),selPts:new Set(),objSel:new Set(),list:[]};
const out=[];let store=[];
const sys={
 mk,structuredClone,THREE:{Vector3:Vec},controls:{},$:()=>dom,document:dom,vp:dom,maskStatus:noop,renderFolders:noop,updateMaskBar:noop,refreshSelection:noop,
 rememberSymmetry:noop,ensureSurface:noop,cancelCreate:noop,trackRules:noop,trackMods:noop,checkSymmetry:noop,
 reconcileSmooth:noop,settleSmooth:noop,reconcileMods:noop,modsBody:()=>({modifiers:[]}),
 translating:md=>md?.kind==='extrude',mergeEnabled:()=>false,clearTransformPreview:noop,snapMark:noop,
 toThree:([x,y,z])=>new Vec(x,z,-y),surfSnap:p=>({p:p.clone()}),
};
const errors=[];
Object.assign(sys,{
 hooks:{}, ui:{}, referenceMesh:true, maskStatus:(msg,error)=>{if(error)errors.push(msg)},showError:msg=>errors.push(msg),
 rayFrom:noop, camera:{getWorldDirection:noop}, raycaster:{ray:{intersectPlane:noop}},
});
mk.mouse={clientX:10,clientY:20};
sys.THREE.Plane=class {setFromNormalAndCoplanarPoint(){}};
function unit(name, names,code=src(name)){
 const clean=code.replace(/^import\s+[\s\S]*?\sfrom\s+['"][^'"]+['"];$/gm,'').replace(/^export /gm,'');
 const result=runInNewContext('(()=>{'+clean+'\n;return {'+names+'}})()',sys,{filename:name});
 Object.assign(sys,result);
}
function part(name, start, end) {
 const code = src(name);
 return code.slice(code.indexOf(start), code.indexOf(end, code.indexOf(start)));
}
unit('facegroups','groupId,starterCube,readGroups,copyGroup,groupIds,groupFaces,joinedGroups');
unit('workmode','changingGeometry,freeMesh');
unit('triangulate','interiorDiagonal');
unit('editmirror','mirrorVisible,showMirror,mirrorPlaneFor,setMirrorFrame,mirrorFrame');
unit('state','ekey,fromServer,loadMasks,maskById');
unit('pick','edgesOf',part('pick','export function edgesOf','function rawEdge'));
unit('draw','pkey,faceNewell',src('draw').match(/^export const pkey = .*$/m)[0]+'\n'+part('draw','export function faceNewell','// a face as triangles'));
unit('editguard','guarded,guardIntact,guardConflict,bevelTargets,preserveBevel');
unit('groupview','groupPlan,isolateGroups,hiddenIntact');
unit('selectpath','endpoints,edgeKey');unit('selection','selectionFor,clearElements,setElements,toggleElement');
unit('rigid','planeOf,adoptRigid,rigidEnforce');unit('formrules','rulePosition');
unit('edit','restore,snapshot,pushHistory,mergeVertex,compact,moveVertex,planConnect,connectPoints,autoPair');
unit('save','patchMask,saveGroups,saveMask,prepareMaskSave,awaitMaskSaves,undoMask,redoMask,rigidBody');
unit('extruderegion','extrudeInput,extrudeRegion,withMirror');
unit('select','clearSel,mergeSelected,connectInput,connectSelected,selectPoint,selectFace,confirmModal,startExtrudeSel,cancelModal,startScale');
unit('bar','selectMask',part('bar','export function selectMask','export function startCreate'));
unit('objxform','joinChosen,undoObj');

const json = value => JSON.parse(JSON.stringify(value));
const equal = (actual,expected) => assert.deepEqual(json(actual),json(expected));
let mode,undo,gate,joinRevision;
sys.api=async(path,options)=>{
 if (!options) return {masks:json(store)};
 const req=JSON.parse(options.body);
 out.push({path,req});
 if(path.endsWith('/join/undo')) {
   assert.equal(req.revision,joinRevision);
   store=undo;
   return {masks:json(store)};
 }
 const join=path.endsWith('/join');
 const mid=join?req.target:path.split('/').at(-1);
 const original=store.find(m=>m.id===mid);
 if(join){
   if(gate) await gate;
   if(mode==='fail') throw Error('Rejected');
   for(const m of store) assert.equal(req.revisions[m.id],m.changed || m.created);
   undo=store;
 } else assert.equal(options.headers['X-Chisel-Mask-Revision'],original.changed||original.created);
 const saved={...original,...(join?req.changes:req),changed:'r'+out.length};
 store=store.filter(m=>!(join&&req.revisions[m.id])&&m.id!==mid).concat(saved);
 if(join) joinRevision=saved.changed;
 if(join&&mode==='lost') throw Error('Lost reply');
 return json(saved);
};
function init(masks){
 mk.history.clear();mk.future.clear();mk.objUndo=[];mk.selMode='v';store=structuredClone(masks);mk.list=masks.map(sys.fromServer);sys.selectMask(masks[0].id);
}
function data(id,verts,faces,groups){return {id,name:id,created:'0',space:true,verts,faces,face_groups:groups,mir:verts.map((_,i)=>i)}}
const a=data('m0001',[[0,0,0],[.01,0,0],[.01,.01,0],[0,.01,0]],[[0,1,2,3]],[1]);
const b=data('m0002',a.verts.map(([x,y,z])=>[x+.02,y,z]),[[0,1,2,3]],[2]);

const evidence={a,b};
{
 sys.window=dom;
 unit('bevel','selectedEdges',part('bevel','export function selectedEdges','function closeCorners'));
 unit('bevelmodal','modifierInput,toggleBevelEdge,bevelCancel');
 const cube=sys.starterCube(false);
 init([data('protected',cube.verts,cube.faces,cube.face_groups)]);
 const m=mk.list[0];
 mk.selMode='e';sys.setElements(m,['1,2','2,3']);
 m.edit_guard={edges:[[0,1]],groups:[]};
 const input=sys.modifierInput(m);
 assert.equal(input.skipped,1);equal([...input.sel],['2,3']);
 m.edit_guard=null;
 const {sel,explicit}=sys.modifierInput(m);
 const md={modifier:true,indices:[],m,sel,explicit,excluded:new Set(),edges:[[1,2],[2,3]],index:-1,w:.001,n:3};
 sys.toggleBevelEdge(md,{a:2,b:1});
 equal(mk.modPreview.mods[0].edges,[[2,3]]);
 sys.toggleBevelEdge(md,{a:1,b:2});
 equal(mk.modPreview.mods[0].edges,[[1,2],[2,3]]);
 sys.bevelCancel(md);
 assert.equal(mk.modPreview,null);assert.equal(out.length,0);
 console.log('Bevel: exact selected edges, strict neighbour skip, exclude/restore/cancel without save OK');
}
// Synthetic back, uprights and seat. Retain identity across equal palette entries.
{
 const chair=data('chair',Array.from({length:10},(_,i)=>[i%5,Math.floor(i/5),0]),
    [0,1,2,3].map(i=>[i,i+1,i+6,i+5]),[3,5,2,1]);
 init([chair]); const m=mk.list[0], initial=sys.snapshot(m);
 equal(sys.groupPlan(m,[1],'new'),[3,7,2,1]);
 equal(sys.groupPlan(m,[0],5),[5,5,2,1]);
 equal(sys.groupPlan(m,[1],0),[3,0,2,1]);
 const merged=sys.groupPlan(m,[],2,new Set([3,5,2]));
 equal(merged,[2,2,2,1]);
 sys.isolateGroups(m,new Set([3,5]));
 for (const [mode,ids,expected] of [['v',[0,2,4],[0,2]],['e',['0,1','3,4'],['0,1']],['f',[0,1,2,3],[0,1]]]) {
   mk.selMode=mode;sys.setElements(m,ids);equal([...sys.selectionFor(m).selected],expected);
 }
 assert.ok(sys.hiddenIntact(m,initial));
 m.v[4].x++;assert.ok(!sys.hiddenIntact(m,initial));m.v[4].x--;
 sys.isolateGroups(m,null);
 sys.pushHistory(m,{...initial,groupsOnly:true});
 sys.readGroups(m,merged);sys.saveGroups(m);await sys.awaitMaskSaves();
 equal(out.at(-1).req,{face_groups:merged,edit_guard:null});
 sys.undoMask();await sys.awaitMaskSaves();equal(store[0].face_groups,chair.face_groups);
 sys.redoMask();await sys.awaitMaskSaves();equal(store[0].face_groups,merged);
 equal(store[0].verts,chair.verts);equal(store[0].faces,chair.faces);
 const prev=sys.snapshot(m);
 m.edit_guard={groups:[1],edges:[[0,1]]};
 sys.pushHistory(m,{...prev,groupsOnly:true});sys.saveGroups(m);await sys.awaitMaskSaves();
 const locked=sys.snapshot(m);
 equal([...sys.bevelTargets(m,new Set(['0,1','1,2','2,7','3,8']))],['2,7']);
 assert.equal(sys.groupPlan(m,[3],0),null);
 assert.equal(sys.groupPlan(m,[1],1),null);
 assert.ok(sys.guardIntact(locked,m));
 assert.ok(sys.guardConflict({...m,modifiers:[{edges:[[1,6]]}]}));
 const n=out.length;
 sys.pushHistory(m,locked);m.v[1].x+=0.1;
 assert.equal(sys.saveMask(m),false);assert.equal(out.length,n);equal(sys.snapshot(m),locked);
 const other=sys.snapshot(m);m.v[2].x+=0.1;sys.pushHistory(m,other);sys.saveMask(m);
 await sys.awaitMaskSaves();equal(store[0].edit_guard,m.edit_guard);
 sys.undoMask();await sys.awaitMaskSaves();equal(sys.snapshot(m),locked);
 sys.undoMask();await sys.awaitMaskSaves();assert.equal(store[0].edit_guard,null);
 sys.redoMask();await sys.awaitMaskSaves();equal(store[0].edit_guard,locked.edit_guard);
 const remapped={...locked,v:[new Vec(),...m.v.map(p=>p.clone())],faces:m.faces.map(f=>f.map(i=>i+1)),vmap:m.v.map((_,i)=>i+1)};
 assert.ok(sys.preserveBevel(m,remapped));
 remapped.v[1].x+=0.01;assert.equal(sys.preserveBevel(m,remapped),false);
 errors.length=0;
 console.log('GROUPS OK: IDs, isolation, metadata, guard, bevel neighbours, undo/redo');
}
function selectPair(i,j){sys.selectPoint(i,false);sys.selectPoint(j,true)}
function join(){
 sys.selectMask(null);
 mk.objSel=new Set([b.id,a.id]);mk.active=a.id;
 return sys.joinChosen();
}
for(mode of ['fail','lost','ok']){
 init([a,b]);
 out.length=0;
 const old=mk.list[0];
 selectPair(0,2);sys.connectSelected();
 // Start join before J's save has settled, then try a stale save while joining.
 let release;
 gate=new Promise(resolve=>{release=resolve});
 const response=join();
 await sys.awaitMaskSaves();
 assert.equal(sys.saveMask(old),false);
 sys.selectMask(a.id);assert.equal(mk.sel,null);
 release();await response;
 if(mode==='fail'){
   assert.equal(errors.pop(),'Rejected');
   assert.equal(mk.history.get(a.id).length,1);
   assert.equal(store.length,2);
   sys.selectMask(a.id);sys.undoMask();await sys.awaitMaskSaves();
   equal(store.find(m=>m.id===a.id).faces,a.faces);
   continue;
 }
 if(mode==='lost') assert.equal(errors.pop(),'Lost reply');
 assert.equal(store.length,1);
 const joined=store[0];
 equal(joined.face_groups,[1,1,2]);
 assert.equal(joined.verts.length,8);
 sys.selectMask(a.id);
 sys.undoMask();sys.redoMask();await sys.awaitMaskSaves();
 assert.equal(out.length,2);
 assert.equal(sys.saveMask(old),false);
 if(mode==='lost') continue;
 selectPair(4,6);sys.connectSelected();await sys.awaitMaskSaves();
 equal(store[0].face_groups,[1,1,2,2]);
 sys.undoMask();await sys.awaitMaskSaves();
 equal(store[0].faces,joined.faces); equal(store[0].face_groups,joined.face_groups);
 sys.redoMask();await sys.awaitMaskSaves();
 equal(store[0].face_groups,[1,1,2,2]);
 evidence.joinOps=json(out);
 sys.undoMask();await sys.awaitMaskSaves();
 // Simulated undo response. Python tests verify the atomic write separately.
 sys.selectMask(null);await sys.undoObj();
 assert.equal(mk.list.length,2);assert.equal(mk.future.size,0);
}
init([a,b]);selectPair(0,2);sys.connectSelected();sys.undoMask();
await sys.awaitMaskSaves();assert.equal(mk.future.get(a.id).length,1);
await join();assert.equal(mk.future.size,0);
console.log('JOIN OK: failed, lost reply, queued save, stale reference, J / undo / redo and object restore');

// A second viewer joined B into A while this viewer still has A alone.
init([a,b]);
const stale=mk.list[0], apiBefore=sys.api;
store=[data(a.id,[...a.verts,...b.verts],[...a.faces,[4,5,6,7]],[1,2])];
store[0].changed='r1';
mk.pending=0;
sys.api=async (path,options)=>{
 if(!options) return {masks:json(store)};
 const rev=options.headers['X-Chisel-Mask-Revision'];
 if(rev!==store[0].changed) throw Error('stale');
 store[0]={...store[0],...JSON.parse(options.body),changed:rev+'a'};
 return json(store[0]);
};
assert.equal(await sys.patchMask(stale,{name:'Stale'}),false);
assert.equal(errors.pop(),'stale');
await sys.loadMasks();
assert.equal(stale.changed,undefined);
assert.equal(sys.saveMask(stale),false);
const fresh=mk.list[0];
assert.equal(await sys.patchMask(fresh,{name:'Good'}),true);
fresh.v[0].x+=.001;
sys.saveMask(fresh);await sys.awaitMaskSaves();
equal(store[0].face_groups,[1,2]);
assert.equal(store[0].verts.length,8);
assert.equal(store[0].name,'Good');
// A lost reply must be reconciled by GET, never blindly stamped on the old object.
const guarded=sys.api;
sys.api=async(path,options)=>{
 const response=await guarded(path,options);
 if(options) throw Error('lost metadata');
 return response;
};
assert.equal(await sys.patchMask(fresh,{name:'Committed'}),false);
await sys.loadMasks();
assert.equal(mk.list[0].name,'Committed');
assert.notEqual(fresh.changed,mk.list[0].changed);
assert.equal(sys.saveMask(fresh),false);
// A slow rename completes on A just before another viewer commits A+B.
// Its late response can acknowledge A only. A queued local edit must conflict,
// survive the subsequent SSE refresh locally, and never overwrite A+B.
init([a,b]);
const editing=mk.list[0];
let unblock,started;
const hold=new Promise(r=>unblock=r),posted=new Promise(r=>started=r);
sys.api=async (path,options)=>{
 if(!options) return {masks:json(store)};
 if(JSON.parse(options.body).name){
   const ack={...a,name:'Slow',changed:'r2'};
   store=[ack,b];started();await hold;return ack;
 }
 return guarded(path,options);
};
const renamePending=sys.patchMask(editing,{name:'Slow'});
await posted;
store=[{...data(a.id,[...a.verts,...b.verts],[...a.faces,[4,5,6,7]],[1,2]),changed:'r3'}];
await sys.loadMasks();
editing.v[0].x=.003;
assert.ok(sys.saveMask(editing));
unblock();
assert.ok(await renamePending);
await assert.rejects(sys.awaitMaskSaves(),/stale/);
await sys.loadMasks();
assert.equal(mk.list[0].v[0].x,.003);
assert.equal(mk.list[0].changed,'r2');
assert.equal(store[0].verts.length,8);
equal(store[0].face_groups,[1,2]);
assert.equal(store[0].changed,'r3');
sys.api=apiBefore;
console.log('METADATA OK: stale / reload / fresh / lost and delayed responses / pending local edit, 8 vertices with groups 1 + 2');

const two=data('m0001',[...a.verts,[.02,0,0],[.02,.01,0]],[[0,1,2,3],[1,4,5,2]],[2,6]);
const cube={...sys.starterCube(),id:'m0001',created:'0',name:'Cube'};
cube.mir=cube.verts.map((_,i)=>i);
evidence.cube=cube;evidence.two=two;
for (const [mesh,i,j] of [[two,0,3],[cube,0,1],[{...two,faces:[[0,1,3],[1,4,5,2]]},0,3],[{...two,face_groups:undefined},0,3]]) {
 init([mesh]);selectPair(i,j);sys.mergeSelected();await sys.awaitMaskSaves();
 const result=store[0];
 const mapped=mesh.faces.map(f=>[...new Set(f.map(x=>x===j?i:x))]);
 const surviving=mapped.flatMap((f,k)=>f.length>=3?[k]:[]);
 const used=[...new Set(surviving.flatMap(k=>mapped[k]))].sort((a,b)=>a-b);
 equal(result.faces,surviving.map(k=>mapped[k].map(v=>used.indexOf(v))));
 if(mesh.face_groups) equal(result.face_groups,surviving.map(k=>mesh.face_groups[k]));
 else assert.equal(result.face_groups,undefined);
 if(mesh===two||mesh===cube) evidence[mesh===two?'pairMerged':'cubeMerged']=result;
}
console.log('MERGE OK: ordered face indices and IDs on two quads, 96 cube faces, collapsed triangle, legacy');

evidence.extrusions=[];
for (const [ids,walls] of [[[0,5],0],[[0,1],6],[[0,2],8],[[0,1,4,5],8]]) {
 init([cube]);mk.selMode='f';out.length=0;
 ids.forEach((fi,i)=>sys.selectFace(fi,i>0));
 const m=mk.list[0],before=sys.snapshot(m);
 sys.startExtrudeSel();
 if(!walls){
   assert.ok(!mk.modal);
   equal(sys.snapshot(m),before); equal([...sys.selectionFor(m).selected],ids);
   assert.match(errors.pop(),/berührt/);
   assert.equal(out.length+mk.history.size+mk.future.size,0);
   continue;
 }
 const md=mk.modal;
 for(const i of md.idx) m.v[i].y+=.005;
 await sys.confirmModal();await sys.awaitMaskSaves();
 const result=store[0];
 assert.equal(result.faces.length,96+walls);
 equal(result.face_groups,[...cube.face_groups,...Array(walls).fill(7)]);
 for(const adjacent of sys.edgesOf(m).values()) assert.equal(adjacent.length,2);
 // At every vertex the incident faces must form a single cycle.
 for(let i=0;i<m.v.length;i++){
   const fan=new Map();
   for(const f of m.faces){
     const k=f.indexOf(i);if(k<0)continue;
     const prev=f.at(k-1);assert.ok(!fan.has(prev));
     fan.set(prev,f[(k+1)%f.length]);
   }
   assert.ok(fan.size>=3);
   const first=fan.keys().next().value;
   let p=first;
   do {const next=fan.get(p);assert.ok(fan.delete(p));p=next} while(p!==first);
   assert.equal(fan.size,0);
 }
 const rim=new Set();
 for(const fi of ids) cube.faces[fi].forEach((a,k,f)=>{
   const key=sys.ekey(a,f[(k+1)%4]); if(!rim.delete(key))rim.add(key);
 });
 for(const [a,b,c,d] of result.faces.slice(96)){
   assert.ok(rim.delete(sys.ekey(a,b)));assert.equal(md.source.get(c),b);assert.equal(md.source.get(d),a);
 }
 assert.equal(rim.size,0);
 evidence.extrusions.push(result);
 sys.undoMask();await sys.awaitMaskSaves();equal(store[0].faces,cube.faces);
 sys.redoMask();await sys.awaitMaskSaves();equal(store[0].faces,result.faces);
}
console.log('EXTRUDE OK: diagonal refused unchanged, edge 102, disjoint 104, 2x2 cap 104, all rims/edges/fans OK');
// Use the real change listener, save queue, modal cancel, Apply and history.
unit('startershapes','starters');
unit('polygeometry','incidence,validLinks');
sys.edgeKey=sys.ekey;
unit('mirrorcheck','describe,checkMirror,presented,invalidate');
unit('mirrorcommit','applyMirror');
const listeners={};
sys.$=id=>({addEventListener:(event,fn)=>{listeners[id]=fn}});
sys.screenOf=()=>[10,20];
unit('input','',part('input',"$('editMirrorApply').addEventListener","$('maskUndo').addEventListener"));
const toggle=checked=>listeners.maskMirror({target:{checked}});
const sheet=sys.starters.get('plane').make();
sheet.faces.splice(5,1);sheet.face_groups.pop();
sheet.verts[2][0]=.0002;
init([data('sheet',sheet.verts,sheet.faces,sheet.face_groups)]);
mk.selMode='e';out.length=0;
const original=mk.list[0];
sys.setElements(original,['6,7'],'6,7');
const saved=sys.snapshot(original);
for(const op of [sys.startExtrudeSel,sys.startScale]){
 op();
 assert.ok(mk.modal);
 if(op===sys.startExtrudeSel) equal([original.faces.length,original.v.length],[16,27]);
 else original.v[6].x+=.003;
 const draft=sys.snapshot(original),queue=mk.saving;
 toggle(true);assert.ok(sys.mirrorVisible(original));
 await listeners.editMirrorApply();
 toggle(false);equal(sys.snapshot(original),draft);
 assert.equal(mk.saving,queue);
 sys.cancelModal();equal(sys.snapshot(original),saved);
 equal([mk.history.size,mk.future.size,out.length],[0,0,0]);
 equal(sys.snapshot(sys.fromServer(store[0])),saved);
}
init([a]);out.length=0;toggle(true);
// The server now evaluates Mirror. Check that only the displayed result can be accepted.
const previousApi=sys.api;
const evaluated={...a,verts:[...a.verts,[-.01,0,0],[-.01,.01,0]],faces:[[0,1,2,3],[3,5,4,0]],
  mir:[0,1,2,3,4,5],face_groups:[1,1],stamp:'seam-1'};
sys.api=async(path,options)=>{
 if(path!=='/api/masks/mirror')return previousApi(path,options);
 const req=JSON.parse(options.body);
 if(!req.accept)return json(evaluated);
 assert.equal(req.accept,evaluated.stamp);
 assert.equal(req.revision,a.created);
 out.push({path,req});
 store=[{...evaluated,changed:'mirror-1'}];
 return json(store[0]);
};
mk.views=new Map();
const preview=sys.checkMirror(mk.list[0],noop);
await new Promise(resolve=>setImmediate(resolve));
await listeners.editMirrorApply();
assert.equal(out.length,0);
mk.views.set(a.id,{userData:{mirrorResult:preview.result}});
await listeners.editMirrorApply();
sys.api=previousApi;
equal([store[0].verts.length,store[0].faces.length,out.length],[6,2,1]);
equal(store[0].face_groups,[1,1]);assert.ok(!store[0].mirror);
sys.undoMask();await sys.awaitMaskSaves();equal(store[0].faces,a.faces);
toggle(true);toggle(false);sys.redoMask();await sys.awaitMaskSaves();
equal(store[0].faces,[[0,1,2,3],[3,5,4,0]]);
const shifted={...a,object_origin:[.2,0,0],verts:a.verts.map(([x,y,z])=>[x+.2,y,z])};
assert.equal(sys.mirrorPlaneFor(sys.fromServer(shifted)).d,.2);
const ground=sys.fromServer({...a,id:'floor',object_origin:[0,0,-.04]});
const target=sys.fromServer({...a,id:'part',object_origin:[.1,.1,.1]});
mk.list=[ground,target];
assert.ok(!sys.setMirrorFrame(target,'part','Z'));
assert.ok(sys.setMirrorFrame(target,'floor','Z'));
assert.ok(!sys.setMirrorFrame(ground,'part','Y'));
assert.equal(sys.mirrorPlaneFor(target).d,-.04);
const angle=Math.PI/8;
ground.object_rotation=[Math.cos(angle),Math.sin(angle),0,0];
const p=sys.mirrorPlaneFor(target);
assert.ok(Math.abs(p.y-Math.SQRT1_2)<1e-10 && Math.abs(p.d+.04*Math.SQRT1_2)<1e-10);
target.object_origin=[.2,.1,.1];
equal(sys.mirrorPlaneFor(target),p);
mk.list=[target];assert.equal(sys.mirrorPlaneFor(target),null);
assert.equal(sys.describe(target),null);
console.log('MIRROR OK: E/S cancel, no queued draft, Apply, Undo and Redo');
{


// Dissolve -> cleanup, same live mask. No redraw/WebGL required.
Object.assign(Vec.prototype,{
 equals(v){return this.x===v.x&&this.y===v.y&&this.z===v.z},
 sub(v){this.x-=v.x;this.y-=v.y;this.z-=v.z;return this},
 cross(v){const {x,y,z}=this;return this.copy(new Vec(y*v.z-z*v.y,z*v.x-x*v.z,x*v.y-y*v.x))},
 lengthSq(){return this.x*this.x+this.y*this.y+this.z*this.z},toArray(){return [this.x,this.y,this.z]}
});
const events={},statuses=[],looseBox={checked:true};
Object.assign(sys,{trackStraight:noop,trackSmooth:noop,setSelMode:k=>mk.selMode=k,edgeKey:sys.ekey,stamp:noop,bridge:noop,fill:noop,
 maskStatus:(msg,bad)=>{statuses.push(msg);if(bad)errors.push(msg)},
 $:id=>id==='cleanDelete'?looseBox:{addEventListener:(event,fn)=>events[id]=fn}});
unit('modifiers','trackMods,reconcileMods,modsBody');
unit('edit','cleanFaces');
unit('weld','weldPairs');
unit('cleanup','cleanupMask',src('cleanup').replace(/^import '.*$/gm,''));
unit('polygeometry','chains,delta,dot,incidence,plane,validLinks');
unit('polygeometry','cross,length');
unit('polydissolve','dissolveVertices');
unit('polyfaces','dissolve,poke');
unit('polygonplan','polygonPlan,polygonResult');
unit('polygonedit','runPolygon');
unit('quads','polesOf',part('quads','export function polesOf','\n}').concat('\n}'));
unit('checks','runCheck,CHECKS,hits');
unit('checkview','drawChecks');
Object.assign(sys.THREE,{BufferGeometry:class{setAttribute(k,v){this[k]=v}},Float32BufferAttribute:class{constructor(list){this.list=list}},Points:class{constructor(g){this.geometry=g}}});
sys.document.querySelector=()=>null;sys.dotMaterial=noop;
const unused=m=>{const used=new Set(m.faces.flat());return m.v.flatMap((p,i)=>used.has(i)?[]:[i])};
const cleanup=async()=>{events.cleanRun();await sys.awaitMaskSaves()};
const cleanResults=[];
for(const extra of [false,true]){
 const source=json(cube);
 if(extra){source.verts.splice(0,0,[.2,.2,.2]);source.faces=source.faces.map(f=>f.map(i=>i+1));source.mir=source.verts.map((p,i)=>i)}
 const edge=source.faces[0].slice(0,2);source.modifiers=[{edges:[edge],type:'bevel',segments:2,width:.001,show:true}];
 init([source,b]);const m=mk.list[0];sys.showMirror(m,true);
 mk.selMode='f';sys.setElements(m,Array.from({length:16},(_,i)=>i));
 sys.runPolygon('dissolve');await sys.awaitMaskSaves();
 mk.selMode='v';sys.clearElements();mk.selPts.clear();
 assert.equal(m.faces.length,81);assert.equal(m.v.length,89+Number(extra));equal(unused(m),extra?[0]:[]);
 const check=()=>{
  mk.checkOn=new Set(['ngon','pole']);mk.checkShow=true;let dots=[];
  sys.drawChecks({add:p=>dots=p.geometry.position.list},m,i=>m.v[i]);
  const poles=sys.polesOf(m);assert.ok(poles.every(i=>m.faces.flat().includes(i)));
  const points=m.v.map(p=>p.toArray().join(','));
  const centers=Array.from({length:dots.length/3},(_,i)=>dots.slice(i*3,i*3+3).join(',')).filter(k=>!points.includes(k));
  assert.equal(centers.length,1);return [dots.length/3,poles.length,centers.length];
 };
 const polesOnly=()=>{
  mk.checkShow=true;mk.checkOn=new Set(['pole']);let count=0;
  sys.drawChecks({add:p=>count+=p.geometry.position.list.length/3},m,i=>m.v[i]);
  assert.equal(count,20);
  return sys.polesOf(m).map(i=>m.v[i].toArray());
 };
 const oldPoles=polesOnly();
 const hitsBefore=check(),history=mk.history.get(m.id).length,posts=out.length;
 if(extra){looseBox.checked=false;await cleanup();equal(unused(m),[0]);looseBox.checked=true}
 await cleanup();const hitsAfter=check();equal(hitsBefore,hitsAfter);equal(unused(m),[]);
 console.log('Dissolve',source.verts.length,'->',89+Number(extra),'->',m.v.length,'markers / poles / centres',hitsAfter,statuses.at(-1));
 assert.equal(out.length,posts+Number(extra));assert.equal(mk.history.get(m.id).length,history+Number(extra));
 equal(polesOnly(),oldPoles);
 if(!extra) assert.match(statuses.at(-1),/Keine losen/);
 equal(sys.groupIds(m),[...source.face_groups.slice(16),1]);equal(m.modifiers[0].edges,[[0,1]]);
 assert.equal(m.v.length,89);assert.equal(m.faces.at(-1).length,16);equal(store.find(r=>r.id===b.id),b);
 cleanResults.push(json(store.find(r=>r.id===m.id)));
 if(extra){sys.undoMask();await sys.awaitMaskSaves();equal(unused(m),[0]);sys.redoMask();await sys.awaitMaskSaves();equal(unused(m),[])}
}
const protectedPart={...a,verts:[...a.verts,[.03,.03,0]],mir:[0,1,2,3,4],cut_verts:[4]};
init([protectedPart]);await cleanup();equal(unused(mk.list[0]),[4]);assert.ok(!sys.polesOf(mk.list[0]).includes(4));assert.match(statuses.at(-1),/geschützt/);
init([{...protectedPart,cut_verts:[],mirror:true,mir:[4,1,2,3,0]}]);await cleanup();equal(unused(mk.list[0]),[4]);assert.ok(!sys.polesOf(mk.list[0]).includes(4));assert.match(statuses.at(-1),/geschützt/);
const notch=data('n',[[0,0,0],[3,0,0],[3,3,0],[2,3,0],[2,1,0],[1,1,0],[1,3,0],[0,3,0]],[[0,1,2,3,4,5,6,7]],[12]);
const ambiguous=data('u',[...a.verts,[0,0,1],[1,1,1]],[[0,1,2,3],[0,4,2,5]],[1,2]);
const coincident=data('zero',[a.verts[0],a.verts[1],a.verts[0],a.verts[3]],a.faces,[2]);
const boundary=data('rim',[[0,0,0],[1,0,0],[2,0,0],[2,1,0],[0,1,0]],[[0,1,2,3,4]],[3]);
const notShared=data('none',[...a.verts,...b.verts],[[0,1,2,3],[4,5,6,7]],[5,9]);
Object.assign(sys,{window:{chiselLang:'de'},previewInput:()=>false,startGrab:noop,startInset:noop,startBevel:noop,openScrew:noop});
unit('editactions','editContext,actions');
sys.navigator={platform:'MacIntel'};
unit('bar','keysFor',part('bar','function keysFor(','export function updateMaskBar'));
function visible(m,idle=true) {
 const actions=sys.editContext(m,idle).visible;
 const hints=sys.keysFor(null,actions);
 assert.equal(hints.some(([key])=>key==='J'),actions.has('connect'));
 assert.ok(['G','M','X'].every(key=>hints.some(([k])=>k===key)));
 return actions.has('connect');
}
init([a]);sys.selectPoint(0,false);
assert.equal(sys.keysFor(null,new Set())[0][0],'1 Punkt gewählt');
assert.ok(!visible(mk.list[0]));
sys.selectPoint(2,true);
assert.equal(sys.keysFor(null,new Set())[0][0],'2 Punkte gewählt');
assert.ok(visible(mk.list[0]));
assert.ok(!visible(mk.list[0],false));
for(const [mesh,i,j] of [[notch,3,6],[ambiguous,0,2],[coincident,0,2],[a,0,1],[boundary,0,2],[notShared,0,6]]){
 init([mesh]);selectPair(i,j);const before=sys.snapshot(mk.list[0]),n=out.length;
 assert.ok(!visible(mk.list[0]));sys.connectSelected();await sys.awaitMaskSaves();
 equal(sys.snapshot(mk.list[0]),before);assert.equal(mk.history.size,0);assert.equal(out.length,n);
}
init([a,b]);selectPair(0,2);mk.sel=b.id;sys.connectSelected();assert.equal(mk.history.size,0);
const splits=[];
for(const [mesh,i,j] of [[a,0,2],[notch,0,4],[boundary,3,0]]){
 init([{...mesh,modifiers:[{type:'bevel',show:true,width:.001,segments:2,edges:[[0,1]]}]}]);
 const m=mk.list[0];sys.showMirror(m,true);selectPair(i,j);
 assert.ok(visible(m));const cmd=sys.actions.get('connect');
 assert.equal(cmd.label,'Punkte verbinden');assert.equal(cmd.short,'J');cmd.run();await sys.awaitMaskSaves();
 assert.equal(sys.edgesOf(m).get(sys.ekey(i,j)).length,2);
 const result=json(store[0]);splits.push(result);equal(result.verts,mesh.verts);
 equal(result.face_groups,[mesh.face_groups[0],mesh.face_groups[0]]);
 equal(result.modifiers[0].edges,[[0,1]]);assert.equal(mk.history.get(m.id).length,1);
 sys.undoMask();await sys.awaitMaskSaves();equal(store[0].faces,mesh.faces);
 sys.redoMask();await sys.awaitMaskSaves();equal(store[0].faces,result.faces);
}

// Use the same Tools dispatch for a combined operation and a manual vertex dissolve.
const patch=data('patch',Array.from({length:9},(_,i)=>[i%3,Math.floor(i/3),0]),
 [0,1,3,4].map(i=>[i,i+1,i+4,i+3]),[2,2,2,2]);
for(const straight of [false,true]){
 init([patch]);const m=mk.list[0];sys.showMirror(m,true);
 mk.selMode='f';sys.setElements(m,[0,1,2,3]);
 sys.actions.get('dissolve').run({straight});await sys.awaitMaskSaves();
 assert.equal(m.v.length,straight?4:8);assert.equal(mk.history.get(m.id).length,1);
 equal([...sys.selectionFor(m).selected],[0]);equal(store[0].face_groups,[2]);
 sys.undoMask();await sys.awaitMaskSaves();equal(store[0].faces,patch.faces);equal(store[0].verts,patch.verts);
 sys.redoMask();await sys.awaitMaskSaves();assert.equal(store[0].verts.length,straight?4:8);
 if(straight)continue;
 const first=json(store[0]);mk.selMode='v';sys.setElements(m,[1,3,4,6]);
 assert.ok(sys.editContext(m,true).visible.has('dissolveVerts'));
 sys.actions.get('dissolveVerts').run();await sys.awaitMaskSaves();
 assert.equal(mk.selMode,'v');assert.equal(mk.selPts.size,0);assert.equal(mk.history.get(m.id).length,2);
 equal(store[0].face_groups,[2]);assert.equal(store[0].verts.length,4);
 sys.undoMask();await sys.awaitMaskSaves();equal(store[0].faces,first.faces);
 sys.redoMask();await sys.awaitMaskSaves();assert.equal(store[0].verts.length,4);
}
console.log('DISSOLVE OK: optional straight rim, manual selection, one step, undo and redo');

// Two closed ends of a gap. Use the real Extrude and confirm handlers; supply
// the exact coincident point pairs normally found by Blender's distance test.
{
  const block = sys.starterCube(false);
  const offset = block.verts.length;
  const rightFaces = block.faces.map(f => f.map(v => v+offset));
  const source = data('junction', [...block.verts,...block.verts.map(([x,y,z]) => [x+.16,y,z])],
    [...block.faces,...rightFaces], [...block.face_groups,...block.face_groups.map(g => g+10)]);
  const sourceCap = 3, targetCap = 11;
  unit('automerge','autoMerge',part('automerge','export function autoMerge','\n}').concat('\n}'));
  sys.mergeEnabled = () => true;
  sys.mergePlan = async md => md.idx.flatMap(v => {
    const target = md.m.v.findIndex((p,i) => i < offset*2 && md.m.v[v].distanceToSquared(p)<1e-16);
    return target < 0 ? [] : [[v,target]];
  });
  for (const [variant,distance] of [['join',.06],['miss',.059],['open',.06],['same winding',.06]]) {
    const fixture = structuredClone(source);
    if (variant === 'open') {
      fixture.faces.splice(targetCap,1);
      fixture.face_groups.splice(targetCap,1);
    }
    if (variant === 'same winding') fixture.faces[targetCap].reverse();
    init([fixture]);
    const m = mk.list[0];
    mk.selMode='f';
    sys.setElements(m,[sourceCap]);
    sys.startExtrudeSel();
    for (const v of mk.modal.idx) m.v[v].x += distance;
    await sys.confirmModal();
    await sys.awaitMaskSaves();
    const result = json(store[0]);
    const groups = fixture.face_groups.filter((_,i) => variant !== 'join' || (i!==sourceCap && i!==targetCap));
    equal(result.face_groups,[...groups,...Array(4).fill(Math.max(...fixture.face_groups)+1)]);
    if (variant === 'join') {
      for (const adjacent of sys.edgesOf(m).values()) assert.equal(adjacent.length,2);
      assert.equal(new Set(result.faces.map(f=>f.slice().sort((a,b)=>a-b).join(','))).size,result.faces.length);
      const rim = fixture.faces[targetCap];
      for (let i=0;i<rim.length;i++) {
        const adjacent=sys.edgesOf(m).get(sys.edgeKey(rim[i],rim[(i+1)%rim.length]));
        const ids=adjacent.map(fi=>result.face_groups[fi]);
        assert.ok(ids.includes(17) && ids.some(id=>id>10 && id<17));
      }
      sys.undoMask(); await sys.awaitMaskSaves();
      equal(store[0].faces,fixture.faces); equal(store[0].face_groups,fixture.face_groups);
      sys.redoMask(); await sys.awaitMaskSaves();
      equal(store[0].faces,result.faces); equal(store[0].face_groups,result.face_groups);
    }
  }
  console.log('EXTRUSION JOIN OK: exact rim, groups, undo/redo, open, miss and same winding');
}
// Keep the real modal, selection, topology and save/history paths. Only the
// screen hit and HTTP store are test doubles in this non-rendered suite.
{
 Object.assign(sys,{performance,renderer:{domElement:dom},pickBridgeEdge:e=>e.hit});
 sys.window.chiselT=s=>s;
 unit('polybridge','bridge,fill');
 unit('polygonplan','polygonPlan,polygonResult,borderRestriction,borderHint');
 unit('polygonedit','commitPolygon');
 unit('bridgerims','rimFinder,bridgeStamp,bridgePair,manualRims');
 unit('bridgemodal','startBridge,applyBridge,aimBridge');
 unit('boundarycommand','runBoundary,boundaryContext');
 const make=(n,b=n)=>{
   const vs=[],fs=[],groups=[];
   for(const [side,k] of [n,b].entries()){
     const o=vs.length;
     for(const r of [.04,.08])for(let i=0;i<k;i++){
       const angle=2*Math.PI*i/k;
       vs.push([r*Math.cos(angle),.04*side,r*Math.sin(angle)]);
     }
     for(let i=0;i<k;i++){
       const j=(i+1)%k,f=[o+k+i,o+k+j,o+j,o+i];
       fs.push(side?f.reverse():f);groups.push(side+1);
     }
   }
   init([data('m0001',vs,fs,groups)]);
   mk.tool='edit';mk.selMode='e';mk.joinPending=null;
   return mk.list[0];
 };
 const click=(a,b)=>sys.aimBridge(mk.modal,{hit:{a,b},target:dom,timeStamp:performance.now()},true);
 for (const [n,k] of [[8,12],[4,4],[8,8]]) {
   const m=make(n,k), old=json(store[0]), saves=out.length;
   sys.setElements(m,['0,1'],'0,1');
   sys.actions.get('bridge').run();
   assert.ok(mk.modal);
   click(0,1);click(1,2);
   assert.equal(mk.modal.first.size,n);assert.ok(mk.modal.problem);
   click(2*n,2*n+1);
   assert.equal(mk.modal.first.size,n);
   if(n===k)assert.equal(mk.modal.plan.faces.length,n);
   else assert.ok(mk.modal.problem&&!mk.modal.plan);
   sys.cancelModal();await sys.awaitMaskSaves();
   equal([...sys.selectionFor(m).selected],['0,1']);equal(store[0],old);
   assert.equal(out.length,saves);assert.ok(!mk.history.get(m.id)?.length);
   if(n!==k)continue;
   const keys=[0,2*n].flatMap(o=>Array.from({length:n},(_,i)=>sys.edgeKey(o+i,o+(i+1)%n)));
   sys.setElements(m,keys);sys.actions.get('bridge').run();
   const planned=json(mk.modal.plan.faces);
   assert.equal(out.length,saves);
   const p=m.v[0].x;m.v[0].x+=.001;
   await sys.confirmModal();assert.ok(mk.modal.stale);assert.equal(out.length,saves);
   m.v[0].x=p;sys.cancelModal();
   sys.actions.get('bridge').run();await sys.confirmModal();await sys.awaitMaskSaves();
   assert.equal(out.length,saves+1);equal(store[0].faces,old.faces.concat(planned));
   equal(store[0].face_groups.slice(0,2*n),old.face_groups);
   assert.equal(mk.history.get(m.id).length,1);
   sys.undoMask();await sys.awaitMaskSaves();equal(store[0].faces,old.faces);
   sys.redoMask();await sys.awaitMaskSaves();equal(store[0].faces,old.faces.concat(planned));
 }
 console.log('BRIDGE MODAL OK: cancel, mismatch, stale preview, manual, one commit, undo/redo');
}
evidence.splits=splits;evidence.cleaned=cleanResults;
console.log('CONNECT OK: Tools, J, valid concave chord, quad, n-gon, guard failures, groups and undo/redo');
}
if(process.argv.includes('--fixture')) console.log(JSON.stringify(evidence));
