// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import {scene,renderer,camera,root} from '../../scene.js';
import {createCurvePicking} from '../curve-picking.js';
import {sm} from '../mesh.js';

const canvas=renderer.domElement;
const ray=new THREE.Raycaster();
const picker=createCurvePicking({canvas,camera,ray,support:()=>sm.mesh});
const layer=new THREE.Group();
layer.name='Groom · preview';
const v=q=>new THREE.Vector3(...q).multiplyScalar(.001);
const screen=q=>picker.screen(v(q));
export function syncVisibility(){
  layer.visible=!!sm.mesh?.visible && !sm.isolation;
}
export function markRoots(rows,failed){
  const points=rows.filter(t=>!t.hidden&&(!failed||t.id===failed)).map(t=>t.guide[0]);
  layer.visible=true;
  if(points.length)draw(points,failed?0xff9249:0x46eba2,true);
}
export function clear(){
  layer.removeFromParent();
  for(const c of layer.children){c.geometry.dispose();c.material.dispose();}
  layer.clear();
}
function draw(data,color,points=false){
  if(!data.length)return;
  const geo=new THREE.BufferGeometry().setFromPoints(data.map(v));
  const obj=points?new THREE.Points(geo,new THREE.PointsMaterial({size:8,sizeAttenuation:false,color})):
    new THREE.LineSegments(geo,new THREE.LineBasicMaterial({color}));
  layer.add(obj);
}
function lines(q){return q.slice(1).flatMap((p,i)=>[q[i],p]);}
export function paint(rows,id,mask,editing,counts={}){
  clear();
  if(!sm.mesh)return;
  layer.matrixAutoUpdate=false;
  layer.matrix.copy(sm.mesh.matrixWorld);
  const neutral=[],near=[],active=[],guides=[],roots=[];
  for(const t of rows){
    if(t.hidden)continue;
    const selected=editing&&id===t.id;
    const batch=selected?active:counts[t.id]?near:neutral;
    for(const q of t.lines)batch.push(...lines(q));
    if(!editing||t.mask!==mask)continue;
    roots.push(t.guide[0]);
    if(selected){
      draw(lines(t.guide),0xffb355);
      draw(t.guide.slice(1),0xffc978,true);
    }else guides.push(...lines(t.guide));
  }
  draw(neutral,0x925f3c);draw(active,0xd07e35);draw(near,0x55c6b7);
  draw(guides,0xba7d4e);draw(roots,0x4ecebb,true);
  scene.add(layer);syncVisibility();
}

function unproject(x,y,z,b){
  return sm.mesh.worldToLocal(new THREE.Vector3((x-b.x)*2/b.width-1,1-(y-b.y)*2/b.height,z)
    .unproject(camera)).multiplyScalar(1000);
}
export function gestureStart(e,g){
  const r=canvas.getBoundingClientRect();
  const start=new THREE.Vector2(e.clientX,e.clientY);
  const hit=picker.hit(e);
  const others=[];
  root?.traverseVisible(o=>{if(o.isMesh)others.push(o);});
  let q,index=0,id=g.id;
  if(g.tool==='plant'){
    if(!hit||ray.intersectObjects(others,false)[0]?.distance<hit.distance-1e-6)return;
    q=sm.mesh.worldToLocal(hit.point.clone()).multiplyScalar(1000).toArray();
  }else{
    // Search actual curve segments. The server repeats visibility tests for every touched fiber.
    let best=g.mode==='comb'&&g.tool==='shape'?g.radius:16;
    for(const t of g.rows){
      if(t.hidden||t.locked||t.mask!==g.mask)continue;
      for(const curve of (g.tool==='shape'&&g.mode==='comb'?t.lines:[t.guide])){
        let prev=screen(curve[0]);
        for(let j=1;j<curve.length;j++){
          const p=screen(curve[j]);
          const a=p.clone().sub(prev);
          const s=Math.max(0,Math.min(1,start.clone().sub(prev).dot(a)/(a.lengthSq()||1)));
          const d=prev.clone().addScaledVector(a,s).distanceTo(start);
          if(d<best){
            const n=s<.5&&j>1?j-1:j;
            const wp=sm.mesh.localToWorld(v(curve[n]));
            const m=wp.clone().project(camera);
            ray.setFromCamera(m,camera);
            if((ray.intersectObjects([sm.mesh,...others],false)[0]?.distance??Infinity)+1e-6>=wp.distanceTo(ray.ray.origin)){
              best=d;q=curve[n];index=n;id=t.id;
            }
          }
          prev=p;
        }
      }
    }
    if(!q)return;
  }
  const z=sm.mesh.localToWorld(v(q)).project(camera).z;
  const at=(x,y)=>unproject(x,y,z,r);
  const begin=at(start.x,start.y);
  const scale=at(start.x+1,start.y).distanceTo(begin);
  const mv=camera.matrixWorldInverse.clone().multiply(sm.mesh.matrixWorld);
  const view=camera.projectionMatrix.clone().multiply(mv).multiply(new THREE.Matrix4().makeScale(.001,.001,.001));
  const eye=sm.mesh.worldToLocal(camera.getWorldPosition(new THREE.Vector3())).multiplyScalar(1000);
  const dir=camera.isOrthographicCamera?new THREE.Vector3(0,0,1).transformDirection(mv.invert()).toArray():null;
  const data={active:id,index,focus:q,path:[],view:view.transpose().toArray(),size:[r.width,r.height],
    depth:g.radius*scale,eye:eye.toArray(),dir,mode:g.tool==='curve'?'guide':g.mode,radius:g.radius,
    fall:g.fall,reach:g.reach,strength:g.strength,keep:g.keep,collision:g.collision};
  return {id,eid:e.pointerId,add(ev){
    data.delta=at(ev.clientX,ev.clientY).sub(begin).toArray();
    data.path.push([ev.clientX-r.x,ev.clientY-r.y]);
    if(data.path.length>128)data.path=data.path.filter((p,i)=>i%2===0);
    return g.tool==='plant'?{op:'plant',center:q,radius:g.radius*scale,config:g.cfg}:{op:'paint',...data};
  }};
}
