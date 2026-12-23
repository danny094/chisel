// SPDX-License-Identifier: AGPL-3.0-or-later
// Run from repo root. Real strand handlers and geometry with an analytic surface,
// orthographic test rays, a DOM stub and in-memory API. No browser or GPU.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
class V {
  copy(v){this.p=v.p.slice();return this;}
  constructor(...p){this.p=p.length?p:[0,0,0]}
  set x(x){this.p[0]=x} get x(){return this.p[0]} get y(){return this.p[1]} get z(){return this.p[2]}
  toArray(){return this.p.slice()} clone(){return new V(...this.p)} set(...p){this.p=p;return this}
  addScaledVector(v,s){this.p=this.p.map((e,i)=>e+v.p[i]*s);return this}
  add(v){return this.addScaledVector(v,1)} sub(v){return this.addScaledVector(v,-1)}
  multiplyScalar(s){this.p=this.p.map(x=>x*s);return this} negate(){return this.multiplyScalar(-1)}
  dot(v){return this.p.reduce((s,x,i)=>s+x*v.p[i],0)} lengthSq(){return this.dot(this)}
  distanceTo(v){return Math.hypot(...this.clone().sub(v).p)}
  lerp(v,s){return this.addScaledVector(v.clone().sub(this),s)}
  cross(v){const [x,y,z]=this.p,[a,b,c]=v.p;return this.set(y*c-z*b,z*a-x*c,x*b-y*a)}
  normalize(){return this.multiplyScalar(1/Math.sqrt(this.lengthSq()))}
  project(camera){return this.multiplyScalar(camera.zoom)}
}
class Target {
  handlers={};style={setProperty() {}};
  addEventListener(k, fn) {(this.handlers[k]??=[]).push(fn)}
  setAttribute() {}
  querySelectorAll() {return this.actions || [];}
  replaceChildren(...nodes){this.options=nodes;}
  async send(key, fields={}) {const ev={target:this,button:0,pointerId:1,
    preventDefault(){},stopImmediatePropagation(){},...fields};
    for(const fn of this.handlers[key]??[]) await fn(ev); await new Promise(setImmediate);
  }
}
const zip=n=>`dist/chisel_mcp-0.43.0-dev.${n}.zip`;
const source=(n,file)=>!n?fs.readFileSync('chisel_mcp/viewer/js/sculpt/'+file,'utf8'):execFileSync('unzip',['-p',zip(n),'viewer/js/sculpt/'+file],{encoding:'utf8'});
function init(n, zoom=1, stored=null, shape='flat', curvature=shape==='arch' ? .70 : 0) {
  const dom=new Map();
  const $=id=>{if (!dom.has(id))dom.set(id,new Target());return dom.get(id)};
  $('strandProfile').actions=['round','stitch'].map(strandProfile=>Object.assign(new Target(),{dataset:{strandProfile}}));
  const normal=new V(0,0,1);
  const size=1/zoom;
  const scale=size*(shape==='ball'?Math.sqrt(3):Math.hypot(1,.35,curvature/2));
  const lift=x=>shape==='ball'?Math.sqrt(size*size-x*x):curvature*size*(1-x*x/(size*size));
  const surfaceNormal=p=>shape==='ball'?p.clone().normalize():new V(2*curvature*p.x/size,0,1).normalize();
  function casts(ray){
    const {origin:o,direction:d}=ray;
    const a=shape==='ball'?1:curvature*d.x*d.x/size;
    const b=shape==='ball'?2*o.dot(d):d.z+2*curvature*o.x*d.x/size;
    const c=shape==='ball'?o.lengthSq()-size*size:o.z-lift(o.x);
    const det=b*b-4*a*c;
    if(det<0)return [];
    const roots=a<1e-10?[-c/b]:[(-b-Math.sqrt(det))/(2*a),(-b+Math.sqrt(det))/(2*a)];
    const hits=[];
    for(const distance of roots){
      if(!(distance>=0))continue;
      const point=o.clone().addScaledVector(d,distance);
      if(Math.abs(point.x)>size||Math.abs(point.y)>size*.35)continue;
      hits.push({point,distance,face:{normal:surfaceNormal(point)}});
      if(shape==='fold')hits.push({point:point.clone().addScaledVector(d,.01*size),distance:distance+.01*size,face:{normal}});
    }
    return hits;
  }
  let samples=0, rays=0, posts=0, disposed=0, request;
  const list = new Map(stored ? [['id-A',structuredClone(stored)]] : []);
  const strands = () => [...list.keys()].map(id=>({id,name:id==='id-A'?'Strang 1':'Strang 2'}));
  const mesh={visible:true,matrixWorld:{getMaxScaleOnAxis:()=>1},updateMatrixWorld(){},localToWorld:x=>x,worldToLocal:x=>x,geometry:{boundingBox:{min:new V(-1,0,-1),max:new V(1,0,1)},boundsTree:{
    raycast(ray){samples++;return casts(ray)}
  }}};
  const canvas=new Target(); canvas.getBoundingClientRect=()=>({left:0,top:0,width:200,height:200});
  let capture=null;
  canvas.setPointerCapture=id=>{capture=id};canvas.hasPointerCapture=id=>id===capture;canvas.releasePointerCapture=()=>{capture=null};
  const vp=new Target(), window=new Target(), frameFns=new Map();
  let tick=0;
  const camera={zoom,getWorldDirection:()=>new V(0,0,-1)};
  const map=(x,y)=>[100+100*x*zoom,100-100*y*zoom];
  class Ray {constructor(origin,dir){this.origin=origin;this.direction=dir}}
  class Raycaster {
    setFromCamera(v,c){this.point=new V(v.x/c.zoom,v.y/c.zoom,0);
      this.ray={intersectPlane:(p)=>new V(this.point.x,this.point.y,p.origin.z)};}
    intersectObjects(){return []} // No other visible mesh in this fixture.
    intersectObject(){rays++;
      if(Math.abs(this.point.x)>size||Math.abs(this.point.y)>size*.35)return [];
      const p=new V(this.point.x,this.point.y,lift(this.point.x));return [{point:p,face:{normal:surfaceNormal(p)}}];}
  }
  class Geometry{
    setFromPoints(points){this.points=points;return this}
    dispose(){this.disposed=true;disposed++}
    setAttribute(key,attr){this[key]=attr}
    setIndex(indices){this.indices=indices}
    computeVertexNormals(){}
  }
  class Mesh{constructor(geometry,material){
    this.geometry=geometry;this.material=material;this.position=new V();this.matrix={copy(){}};
    this.scale={set:(...v)=>{this.radius=v;}};this.quaternion={identity(){},setFromUnitVectors(){}};
  }}
  const baseObject={name:'Neutral Sphere',visible:true};
  const priorObject={name:'Strand',visible:true};
  const world={traverseVisible(fn){this.traverse(fn)},traverse(fn){fn(baseObject);fn(priorObject);}};
  class Group {children=[];matrix={copy(){}};add(x){this.children.push(x)} remove(x){this.children=this.children.filter(y=>y!==x)}}
  const mat=class{constructor(opts){Object.assign(this,opts)}};
  const draw=class{constructor(geometry,mat){this.geometry=geometry;this.material=mat}computeLineDistances() {}};
  const THREE={ShapeUtils:{area:()=>1,triangulateShape:ps=>ps.slice(2).map((_,i)=>[0,i+1,i+2])},Vector2:V,Vector3:V,Ray,Raycaster,DoubleSide:2,LineBasicMaterial:mat,LineDashedMaterial:mat,PointsMaterial:mat,CanvasTexture:mat,
    Line:draw,Points:draw,Mesh,SphereGeometry:Geometry,MeshStandardMaterial:mat,Float32BufferAttribute:class { constructor(array){this.array=array;} },BufferGeometry:Geometry,Group,Plane:class{setFromNormalAndCoplanarPoint(_,origin){this.origin=origin;return this}},
    MathUtils:{lerp:(a,b,t)=>a+(b-a)*t,clamp:(x,a,b)=>Math.max(a,Math.min(b,x))}};
  const sc={on:true}, hooks={};
  const v=vm.createContext({THREE,$,sc,hooks,camera,vp,window,renderer:{domElement:canvas},root:world,scene:new Group(),
    structuredClone,loadStrandMeshes:async()=>{},sm:{mesh,strands:new Set(),obj:'Neutral Sphere',strandBinding:'fixture'},th:{}, sculptStatus(text,error){sc.notice={text,error}},loadVersion(){},isTyping:()=>false,
    URLSearchParams, Option:class { constructor(label,value){this.label=label;this.value=value;} },
    api:async (url,options)=>{
      if(options){
        request=JSON.parse(options.body);posts++;
        const id=request.strand ?? 'id-B';
        list.set(id,structuredClone(request.graph));
        return {version:1+posts,mesh:id==='id-A'?'Strand':'Strand B',strand:id,strands:strands()};
      }
      const q=new URLSearchParams(url.split('?')[1]);
      const id=q.get('strand') || (list.has('id-A')?'id-A':null);
      const g=list.get(id) ?? null;
      return {strand:g?id:null,strands:strands(),graph:structuredClone(g),mesh:g?(id==='id-A'?'Strand':'Strand B'):null,
              scale,valid:true,binding:'fixture',version:1+posts};
    },
    document:{documentElement:{lang:'en'},createElement:()=>({getContext:()=>({fillRect(){},beginPath(){},arc(){},fill(){}})})},
    requestAnimationFrame(fn){frameFns.set(++tick,fn);return tick;},cancelAnimationFrame(key){frameFns.delete(key);}
  });
  const geo=source(n,'strand-geometry.js').replace(/^import.*$/gm,'').replace(/export /g,'');
  const strandSource=source(n,'strand.js');
  const picking=strandSource.includes('./curve-picking.js') ? source(n,'curve-picking.js').replace(/^import.*$/gm,'').replace(/export /g,'')+'\n' : '';
  const js=strandSource.replace(/^import.*$/gm,'');
  const volumeJS=source(n,'strand-volume.js').replace(/^import.*$/gm,'').replace(/export /g,'');
  const features=source(n,'strand-features.js').replace(/^import.*$/gm,'').replace(/export /g,'');
  const rep=source(n,'strand-repetition.js').replace(/^import.*$/gm,'').replace(/export /g,'').replace(/^const presets = await.*$/m,'const presets='+source(n,'strand-presets.json'));
  vm.runInContext('const {RepeatVolume,isRepeated,sampleCount}=(()=>{'+rep+';return {RepeatVolume,isRepeated,sampleCount}})();'+'\n'+geo+'\n'+features+'\n'+volumeJS+'\n'+picking+js,v,{filename:'packaged-strand.js'});
  const state=()=>vm.runInContext('({graph,gesture,branch,selected,undo:undo.length,redo:redo.length,...(typeof radiusEdit==="undefined"?{}:{radiusEdit})})',v);
  const fire=(e,x,y)=>vp.send(e,{target:canvas,clientX:x,clientY:y});
  const flush=()=>{for(const [key,fn] of frameFns){frameFns.delete(key);fn();}};
  return {script:code=>vm.runInContext(code,v),saved:id=>list.get(id),lastRequest:()=>request,setBinding:value=>v.sm.strandBinding=value,$,map,fire,flush,state,window,sc,hooks,baseObject,priorObject,disposals:()=>disposed,
    volume:()=>vm.runInContext('volume',v),posts:()=>posts,frames:()=>frameFns.size,counts:()=>({samples,rays})};
}


const N=Number(process.argv[2]||0);
const out=[];
async function drag(t,a,b,y=100) {
 await t.fire('pointerdown',a,y);
 for (let x=a+10;x<=b;x+=10) {
  await t.fire('pointermove',x,y); t.flush();
  assert.ok(t.script('drawable[0]?.length'), 'missed intermediate '+x);
  assert.ok(t.script('volume.group.visible || repeatedVolume.mesh.visible'),'no volume at '+x);
  assert.ok(Math.abs(t.script("pickNodes[1].x*camera.zoom")-((x-100)/100))<1e-5);
 }
 await t.fire('pointerup',b,y);
}
for(const shape of ['arch','flat','ball'])for (const size of [1,100])for (const profile of ['round','stitch']){
 const t=init(N,1/size,null,shape);
 await t.$('sculptStrand').send('click');
 await drag(t,20,60);
 if(profile==='stitch')await t.$('strandProfile').actions[1].send('click');
 assert.ok(!t.$('strandSave').disabled);
 const short=structuredClone(t.state().graph);
 await drag(t,60,180);
 const long=structuredClone(t.state().graph);
 assert.equal(t.posts(),0);
 await t.$('strandUndo').send('click');assert.deepEqual(structuredClone(t.state().graph),short);
 await t.$('strandRedo').send('click');assert.deepEqual(structuredClone(t.state().graph),long);
 const check=(u)=>{
  const points=u.script('drawable.flat().map(p=>p.toArray())');
  assert.ok(points.length);
  for(const [X,Y,Z] of points){
   const x=X/size,z=Z/size;
   const aim=shape==='ball'?Math.sqrt(1-x*x-(Y/size)**2):shape==='arch'?.7*(1-x*x):0;
   assert.ok(Math.abs(z-aim)<1e-6);
  }
  assert.ok(Math.abs(points.at(-1)[0]/size-.8)<1e-6);
 };
 check(t);
 await t.fire('pointerdown',180,100);await t.fire('pointermove',201,100);t.flush();await t.fire('pointerup',201,100);
 assert.deepEqual(structuredClone(t.state().graph),long);
 assert.ok(!t.$('strandSave').disabled);
 await t.$('strandSave').send('click');assert.equal(t.posts(),1);
 const g=t.lastRequest().graph;
 assert.deepEqual(g,long);
 const u=init(N,1/size,g,shape);await u.hooks.openStrand('id-A');
 check(u);assert.deepEqual(structuredClone(u.state().graph),long);
 if(shape==='arch'){
   out.push({size,profile,short,long});
   await u.fire('dblclick',100,100);
   assert.ok(u.state().branch);
   await u.fire('pointermove',100,68);u.flush();
   await u.fire('pointerdown',100,68);await u.fire('pointerup',100,68);
   assert.equal(u.state().graph.edges.length,3);
   assert.ok(u.script('drawable.every(x=>x.length)'));
   assert.ok(!u.$('strandSave').disabled);
   out.at(-1).fork=structuredClone(u.state().graph);
 }
}
for (const shape of ['ball','arch','flat']) {
 const t=init(N,1,null,shape);
 await t.$('sculptStrand').send('click');
 await drag(t,20,180);
 const g=structuredClone(t.state().graph);
 await t.fire('pointerdown',20,100);await t.fire('pointermove',50,100);t.flush();
 assert.ok(Math.abs(t.state().graph.nodes[0][0]+.5)<1e-5);
 await t.fire('pointercancel',50,100);
 assert.deepEqual(structuredClone(t.state().graph),g);
 if (shape==='arch') {
   await t.fire('pointerdown',180,100);await t.fire('pointerup',180,100);
   const [hx,hy]=t.map(...g.edges[0][3]);
   await t.fire('pointerdown',hx,hy);
   assert.equal(t.state().gesture.type,'handle');
   await t.fire('pointermove',hx,hy-10);t.flush();await t.fire('pointerup',hx,hy-10);
   assert.ok(Math.abs(t.state().graph.edges[0][3][1]-.1)<1e-6);
   assert.deepEqual(structuredClone(t.state().graph.nodes),g.nodes);
   assert.ok(t.script("drawable[0]?.length"));
 }
}
const fold=init(N,1,null,'fold');
await fold.$('sculptStrand').send('click');
await fold.fire('pointerdown',20,100);await fold.fire('pointerup',180,100);
assert.equal(fold.state().graph,null);assert.equal(fold.posts(),0);
const multi=init(N,1,out[0].fork,'arch');
await multi.hooks.openStrand('id-A');
await multi.fire('pointerdown',100,68);await multi.fire('pointermove',112,74);multi.flush();await multi.fire('pointerup',112,74);
assert.deepEqual(structuredClone(multi.state().graph.edges.slice(0,2)),out[0].fork.edges.slice(0,2));
assert.ok(Math.abs(multi.state().graph.nodes[3][0]-.12)<1e-5);
// A long, folded path with the smallest heads at valid spacing exceeds 192.
const many=init(N,1,{normal:[0,0,1],profile:'stitch',repeat:{size:.5,spacing:1},
 nodes:[[-.9,-.2,0,.008],[.9,-.2,0,.008],[.9,.2,0,.008],[-.9,.2,0,.008]],
 edges:[[0,1,[-.3,-.2,0],[.3,-.2,0]],[1,2,[.9,-.1,0],[.9,.1,0]],[2,3,[.3,.2,0],[-.3,.2,0]]]
});
await many.hooks.openStrand('id-A');
assert.match(many.$('strandRepeatStatus').textContent,/Zu viele/);
assert.equal(many.$('strandSave').disabled,true);
console.log('STRAND OK: endpoint, controls, branch, undo, save/reopen stub, fold and repeat limit');