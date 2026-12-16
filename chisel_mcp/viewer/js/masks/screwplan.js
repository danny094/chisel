// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { eligible, touchesRule, polygonResult } from './polygonplan.js';
import { groupId } from './facegroups.js';
import { region } from './polyfaces.js';
import { cross, delta, dot, length, validLinks, incidence } from './polygeometry.js';
import { compactPlanarBand, positiveTriangles, storedPoints } from './planarband.js';
import { circle, fastener } from './screwpreset.js';

const unsuitable='Eine ebene, konvexe Auswahl derselben Gruppe im freien Netz wählen.';
const tight='Zu wenig Platz für Kopf und Öffnung auf der Auswahl.';
const unsafe='Kein sicherer Lochrand bei diesen Maßen.';
function requireFit(ok,reason=unsafe) { if (!ok) throw new Error(reason); }
const area=([x,y],[a,b],[c,d])=>(a-x)*(d-y)-(b-y)*(c-x);

// Triangulate between nested CCW convex loops, keeping every collinear border split.
// Advance one boundary at a time. Prefer the route with the largest minimum triangle.
function band(outer,inner,xy,faces) {
  const n=outer.length, k=inner.length;
  const distance=id=>Math.hypot(xy.get(id)[0]-xy.get(outer[0])[0],xy.get(id)[1]-xy.get(outer[0])[1]);
  const offset=inner.indexOf(inner.reduce((a,b)=>distance(a)<distance(b)?a:b));
  const best=Array.from({length:n+1},()=>Array(k+1).fill(null));
  best[0][0]={score:Infinity};
  for (let i=0;i<=n;i++) for (let j=0;j<=k;j++) {
    const step=best[i][j];
    if (!step) continue;
    function offer(x,y,tri) {
      const score=Math.min(step.score,area(...tri.map(id=>xy.get(id))));
      if (score>(best[x][y]?.score??1e-12)) best[x][y]={score,tri,prev:step};
    }
    const a=outer[i%n], b=inner[(offset+j)%k];
    if (i<n) offer(i+1,j,[a,outer[(i+1)%n],b]);
    if (j<k) offer(i,j+1,[a,inner[(offset+j+1)%k],b]);
  }
  requireFit(best[n][k]);
  for (let step=best[n][k];step.tri;step=step.prev) faces.push(step.tri);
}

export function screwPlan(m,sel,options) {
  requireFit(eligible(m,sel) && sel.mode==='f' && sel.selected.size<=64,unsuitable);
  const selected=new Set([...sel.selected].sort((a,b)=>a-b));
  requireFit(!touchesRule(m,selected),'Die Auswahl berührt eine Formregel oder Bindung.');
  const patch=region(m,selected);
  const id=groupId(m.faces[selected.values().next().value]);
  requireFit(patch && patch.loop.length<=128 && [...selected].every(i=>groupId(m.faces[i])===id),unsuitable);
  const {loop,inside,p:{n,c,eps}}=patch;
  const {shaft,head,length:depth,row,axis}=options;
  const count=row?options.count:1, pitch=row?options.pitch/1000:0;
  const r=shaft/2000,h=head/2000,l=depth/1000;
  requireFit(r>=.0005 && h>=r+.00005 && h<=.04 && l>=.001 && l<=.2 &&
    Number.isInteger(count) && count>=1 && count<=16,'Maße prüfen. Der Kopf muss größer als der Schaft sein.');
  requireFit(!row || pitch>2*h+.00002,'Reihe zu eng. Achsabstand vergrößern.');
  const d=cross(cross(n,delta(m.v[loop[1]],m.v[loop[0]])),n);
  requireFit(length(d)>eps,unsuitable);
  let u={x:d.x/length(d),y:d.y/length(d),z:d.z/length(d)};
  if (axis==='V') u=cross(n,u);
  const v=cross(n,u);
  const xy=new Map(loop.map(i=>{const q=delta(m.v[i],c);return [i,[dot(u,q),dot(v,q)]];}));
  const outline=[...xy.values()];
  const centers=Array.from({length:count},(_,i)=>(i-(count-1)/2)*pitch);
  const clearance=(a,b,q)=>area(a,b,q)/Math.hypot(a[0]-b[0],a[1]-b[1]);
  for (let i=0;i<loop.length;i++) {
    const a=outline[i],b=outline[(i+1)%loop.length];
    requireFit(outline.every(q=>clearance(a,b,q)>=-eps),unsuitable);
    requireFit(centers.every(x=>clearance(a,b,[x,0])>h+.00002),tight);
  }
  const point=(x,y,z=0)=>m.v[0].clone().copy(c).addScaledVector(u,x).addScaledVector(v,y).addScaledVector(n,z);
  const points=[], faces=[], parts=[], rims=[];
  const add=(x,y)=>{
    const index=m.v.length+points.push(point(x,y))-1;
    xy.set(index,[x,y]);
    return index;
  };
  // For arrays share separators only inside the patch. No T-junctions on adjacent faces.
  const lower=[], upper=[];
  if (count>1) {
    const half=r+(h-r)*.28;
    const stations=[centers[0]-half,...centers.slice(1).map(x=>x-pitch/2),centers.at(-1)+half];
    for (const x of stations) {
      for (const y of [-half,half]) {
        requireFit(outline.every((a,i)=>clearance(a,outline[(i+1)%loop.length],[x,y])>.00002),tight);
        (y<0?lower:upper).push(add(x,y));
      }
    }
    band(loop,lower.concat(upper.slice().reverse()),xy,faces);
  }
  centers.forEach((x,i)=>{
    const rim=circle.map(([a,b])=>add(x+r*a,r*b));
    rims.push(rim);
    band(count===1?loop:[lower[i],lower[i+1],upper[i+1],upper[i]],rim,xy,faces);
    parts.push(fastener((a,b,z)=>point(x+a,b,z),r,h,l));
  });
  requireFit(m.v.length+points.length<=20000);
  // Reject triangles that would fold or collapse at project storage precision.
  const vertex=i=>i<m.v.length?m.v[i]:points[i-m.v.length];
  const stored=storedPoints(vertex);
  requireFit(positiveTriangles(faces,stored,n));
  // Rows have multiple openings and shared separators. Keep their validated strip.
  const patchFaces=count===1 ? compactPlanarBand(faces,vertex,stored,n) : faces;
  const borders=incidence([loop,...rims.map(ids=>ids.slice().reverse())]);
  for (const [key,uses] of incidence(patchFaces)) {
    const edge=borders.get(key)?.[0];
    requireFit(edge ? uses.length===1 && uses[0].a===edge.a : uses.length===2 && uses[0].a===uses[1].b);
    borders.delete(key);
  }
  requireFit(!borders.size && validLinks(patchFaces,new Set(xy.keys())));
  const {result}=polygonResult(m,{remove:selected,retire:inside,points,faces:patchFaces,groups:patchFaces.map(()=>id)});
  return {result,parts};
}
