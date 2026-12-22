// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import {scene,root} from '../scene.js';
import { Mesh,MeshStandardMaterial,BufferGeometry,Float32BufferAttribute,DoubleSide } from 'three';
import { Vector3, Raycaster, Plane, Quaternion } from 'three';
import { camera, renderer, toThree, vp } from '../scene.js';
import { pointerRay } from '../thread-utils.js';
import { allowed, find, xyz } from './model.js';

const canvas = document.createElement('canvas');
canvas.className = 'rig-layer';
const c = canvas.getContext('2d');
const colors = {main:'#ffad50',arm:'#3ee1ca',leg:'#70adff'};
const rings = ['#ff887a','#b1ed83','#72baff'];
const ray = new Raycaster();
const project = p => {
  const v = toThree(p).project(camera);
  return [(v.x+1)*canvas.clientWidth/2,(1-v.y)*canvas.clientHeight/2];
};
export const local = e => {
  const r = renderer.domElement.getBoundingClientRect();
  return [e.clientX-r.left,e.clientY-r.top];
};
export function onPlane(e, depth) {
  const p = pointerRay(ray,e,renderer.domElement,camera).ray;
  if (Math.abs(p.direction.z)<.02) return null;
  const q=p.intersectPlane(new Plane(new Vector3(0,0,1),depth),new Vector3());
  return q && [q.x,depth,q.y];
}
export function constrained(e, a) {
  if (!a.axis) return onPlane(e,a.origin[1]);
  const i=xyz.indexOf(a.axis), u=[0,0,0];
  u[i]=1;
  const dir=toThree(u), from=toThree(a.origin);
  const r=pointerRay(ray,e,renderer.domElement,camera).ray;
  const normal=r.direction.clone().addScaledVector(dir,-dir.dot(r.direction));
  if (normal.length()<.04) return null;
  const hit=r.intersectPlane(new Plane().setFromNormalAndCoplanarPoint(normal.normalize(),from),new Vector3());
  if (!hit) return null;
  const p=a.origin.slice();
  p[i]+=hit.sub(from).dot(dir);
  return p;
}
export function mount() { vp.append(canvas); }
let surface, last, hidden;
function surfaceView(skin) {
  if(hidden&&(!skin||hidden!==root)){hidden.visible=true;hidden=null;}
  if(skin&&root){hidden=root;root.visible=false;}
  if(skin===last)return;
  last=skin;
  if(surface){scene.remove(surface);surface.geometry.dispose();surface.material.dispose();surface=null;}
  if(!skin)return;
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(skin.points.flatMap(([x,y,z])=>[x,z,-y]),3));
  g.setIndex(skin.triangles.flat());g.computeVertexNormals();
  surface=new Mesh(g,new MeshStandardMaterial({color:0x94abbd,roughness:.78,side:DoubleSide}));
  scene.add(surface);
}
export function unmount() {surfaceView(null);canvas.remove();}
const visible = (s,n) => !s.pose || !s.simple || n.kind==='target';
export function pick(s,e) {
  const [x,y]=local(e);
  let best=Infinity, hit;
  for(const n of s.nodes) {
    if (!visible(s,n)) continue;
    const [u,v]=project(s.positions[n.id]), d=Math.hypot(x-u,y-v);
    if(d<best && d<=n.size/2+5){best=d;hit=n;}
  }
  return hit;
}
function line([x,y],[u,v],color,width=2,dash=[]) {
  c.beginPath();c.moveTo(x,y);c.lineTo(u,v);
  c.setLineDash(dash);c.strokeStyle=color;c.lineWidth=width;c.stroke();c.setLineDash([]);
}
function circle(x,y,r,color,w=1.5,fill=null) {
  c.beginPath(); c.arc(x,y,r,0,2*Math.PI);
  if(fill){ c.fillStyle=fill;c.fill(); }
  c.strokeStyle=color;c.lineWidth=w;c.stroke();
}
function sphere(n,[x,y],selected=false) {
  const r=n.size/2, col=colors[n.color];
  if (selected) circle(x,y,r+6,'#fff2be',2);
  if (n.kind==='end') {
    c.fillStyle='#1a222a'; c.strokeStyle=col;c.lineWidth=2;
    c.fillRect(x-6,y-6,12,12);c.strokeRect(x-6,y-6,12,12);return;
  }
  const g=c.createRadialGradient(x-r*.35,y-r*.4,1,x,y,r);
  g.addColorStop(0,'#ffffffc0');g.addColorStop(.55,col+'88');g.addColorStop(1,col+'44');
  circle(x,y,r,col,2,g);
  if(n.kind==='root') circle(x,y,r+3,col);
  if(n.kind==='hinge') line([x-r*.65,y],[x+r*.65,y],'white',2.5);
  else circle(x,y,n.kind==='target'?r*.48:2,'white',2);
}
function link(a,b,color,width,free) {
  line(a,b,'#101417ad',width+2);line(a,b,color,width);
  if(free) return;
  const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
  if(len<42) return;
  c.save();c.translate(a[0]+dx*.57,a[1]+dy*.57);c.rotate(Math.atan2(dy,dx));
  for(const sign of [-1,1]) line([-5,sign*5],[3,0],'white',2);
  c.restore();
}
function label(str,[x,y]) {
  c.font='bold 12px system-ui'; c.lineWidth=3; c.strokeStyle='#101318';
  c.strokeText(str,x,y);c.fillStyle='#ffdf8d';c.fillText(str,x,y);
}
// Draw local axes in the parent's evaluated frame. One revolution = 360 degrees.
function drawLimits(s,n,center) {
  const [x,y]=center;
  const q=new Quaternion(...s.frames[n.id]);
  const unit = (i) => new Vector3().setComponent(i,1).applyQuaternion(q);
  const p=toThree(s.positions[n.id]);
  const scale=2*p.distanceTo(camera.position)*Math.tan(camera.fov*Math.PI/360)/canvas.clientHeight;
  for(const axis of allowed(n)) {
    const i=xyz.indexOf(axis), hinge=n.kind==='hinge';
    const start=hinge ? (s.range?.min??n.min) : -180, stop=hinge ? (s.range?.max??n.max) : 180;
    let u=unit((i+1)%3), v=unit((i+2)%3);
    if(hinge) {
      const child=s.nodes.find(j=>j.parent===n.id);
      if(child){
        const direction=new Vector3(...child.p).sub(new Vector3(...n.p)).applyQuaternion(q);
        const normal=unit(i);
        direction.addScaledVector(normal,-direction.dot(normal));
        if(direction.lengthSq()>1e-10) {
          u=direction.normalize();
          v=normal.cross(u);
        }
      }
    }
    const pt=deg=>{
      const t=deg*Math.PI/180;
      const d=u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v,Math.sin(t));
      const a=p.clone().addScaledVector(toThree(d.toArray()),scale*61);
      return project([a.x,-a.z,a.y]);
    };
    c.beginPath(); c.moveTo(...pt(start));
    for(let t=start+2;t<stop;t+=2) c.lineTo(...pt(t));
    c.lineTo(...pt(stop)); c.setLineDash([5,4]);c.lineWidth=2.5;
    c.strokeStyle=hinge?'#ffd073':rings[i];c.stroke();c.setLineDash([]);
    if(hinge){
      const angle=n.angles[i];
      line(center,pt(angle),'#fff2c5',2);
      for(const t of [start,stop]) {
        const [a,b]=pt(t);circle(a,b,3,'#ffda87',1,'#16191b');
        label(t+'°',[a+(a<x?-32:7),b+(b<y?-7:14)]);
      }
      label(axis+' '+(+angle.toFixed(1))+'°',[x+26,y-12]);
    }
  }
}
export function draw(s) {
  surfaceView(s.skin);
  const d=window.devicePixelRatio||1, w=canvas.clientWidth, h=canvas.clientHeight;
  if(!w||!h) return;
  if(canvas.width!==Math.round(d*w)||canvas.height!==Math.round(d*h)){
    canvas.width=Math.round(d*w);canvas.height=Math.round(d*h);
  }
  c.setTransform(d,0,0,d,0,0);c.clearRect(0,0,w,h);
  const a=s.action, pos=n=>project(a?.type==='end'&&n.id===s.selected?a.p:s.positions[n.id]);
  for(const n of s.nodes) if(n.parent) {
    const parent=find(s,n.parent);
    link(pos(parent),pos(n),colors[parent.color],parent.color==='main'?6:3,n.kind==='end');
  }
  const n=find(s);
  if(n && a?.p && ['attach','goal'].includes(a.type)){
    const b=project(a.p);
    line(pos(n),b,'#ffcd77',2,[6,4]);circle(...b,6,'#ffcd77');
  }
  if(n && s.pose && !s.simple && !['target','end'].includes(n.kind)) drawLimits(s,n,pos(n));
  for(const node of s.nodes) if(visible(s,node)){
    const sel=node===n;
    sphere(sel&&a?.size?{...node,size:a.size}:node,pos(node),sel);
  }
  if(s.skin&&s.binding){
    const i=s.spot??0, row=s.skin.gaps[i];
    if(row){
      const [a,b,d,gap]=row,p=project(s.skin.points[a]),q=project(s.skin.points[b]);
      const x=(p[0]+q[0])/2,y=(p[1]+q[1])/2;
      const col=gap<.001?'#54ead3':'#ffb143';
      const left=x>w*.53?x-205:x+60,top=Math.max(24,y-90);
      circle(x,y,9,col,2);line([x,y],[left+70,top+16],col,1.5);
      c.fillStyle='#17191e';c.fillRect(left,top,140,32);
      c.fillStyle=col;c.font='bold 14px system-ui';c.textAlign='center';c.fillText('#'+(i+1)+'   '+gap.toFixed(2)+' mm',left+70,top+21);c.textAlign='start';
    }
  }
  if(s.ghost && s.tool) {c.globalAlpha=.65;sphere(s.ghost,project(s.ghost.p));c.globalAlpha=1;}
}
