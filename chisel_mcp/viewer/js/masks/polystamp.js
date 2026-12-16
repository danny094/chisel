// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// A local planar cut, not a solid boolean. Partition the annulus into wedges
// so every original border edge (including collinear subdivisions) survives.
import { groupId } from './facegroups.js';
import { compactPlanarBand, positiveTriangles, storedPoints } from './planarband.js';
import { region } from './polyfaces.js';
import { cross, delta, dot, length, validLinks } from './polygeometry.js';

// Each sector has one outer edge and an inner arc. Split its triangles
// between both outer endpoints. Never form an ear from three collinear rim points.
function sector(coords) {
  let best=null, quality=1e-12;
  for (let k=2;k<coords.length;k++) {
    const triangles=[[0,1,k]];
    for (let i=2;i<coords.length-1;i++) triangles.push([i<k?1:0,i,i+1]);
    let score=Infinity;
    for (const tri of triangles) {
      const [[x,y],[a,b],[d,e]]=tri.map(j=>coords[j]);
      score=Math.min(score,(a-x)*(e-y)-(b-y)*(d-x));
    }
    if (score>quality) { best=triangles; quality=score; }
  }
  return best;
}

function contour(angle,r,shape) {
  const x=Math.cos(angle), y=Math.sin(angle);
  if (shape==='circle') return [x*r,y*r];
  // Intersect the ray with a rounded box. The enclosing circle stays inside the patch.
  let lo=0, hi=r;
  for (let i=0;i<24;i++) {
    const t=(hi+lo)/2;
    const dx=Math.max(Math.abs(x*t)-.63*r,0), dy=Math.max(Math.abs(y*t)-.37*r,0);
    if (dx*dx+dy*dy<(.19*r)**2) lo=t; else hi=t;
  }
  return [lo*x,lo*y];
}

export function stamp(m,selected,{shape='circle',size=65,hole=false}={}) {
  if (!['circle','rounded'].includes(shape) || !(size>=20 && size<=85)) return null;
  const regionData=region(m,selected);
  if (!regionData) return null;
  const {loop,inside,p}=regionData, {n,c}=p;
  const id=groupId(m.faces[selected.values().next().value]);
  if (!p.fan || loop.length>64 || [...selected].some(i=>groupId(m.faces[i])!==id)) return null;
  let u=cross(cross(n,delta(m.v[loop[1]],m.v[loop[0]])),n);
  const len=length(u);
  if (!(len>p.eps)) return null;
  u={x:u.x/len,y:u.y/len,z:u.z/len};
  const v=cross(n,u);
  const outer=loop.map(i=>delta(m.v[i],c)).map(d=>[dot(u,d),dot(v,d)]);
  const angles=[], starts=[];
  let clearance=Infinity;
  for (let i=0;i<loop.length;i++) {
    const [x,y]=outer[i], [a,b]=outer[(i+1)%loop.length];
    const det=x*b-y*a;
    clearance=Math.min(clearance,det/Math.hypot(a-x,b-y));
    const angle=Math.atan2(y,x), arc=Math.atan2(det,x*a+y*b);
    const steps=Math.ceil(arc/(Math.PI/16));
    starts.push(angles.length);
    for (let j=0;j<steps;j++) angles.push(angle+arc*j/steps);
  }
  if (!(clearance>1e-4) || angles.length>64 || m.v.length+angles.length>20000) return null;
  const inner=angles.map(angle=>contour(angle,clearance*size/100,shape));
  const points=inner.map(([a,b])=>({
    x:c.x+a*u.x+b*v.x,y:c.y+a*u.y+b*v.y,z:c.z+a*u.z+b*v.z,
  }));
  // The project stores five decimal places per coordinate. Do not offer a rim
  // that may collapse on save, even if it looks valid at display precision.
  if (points.some((pt,i)=>length(delta(pt,points[(i+1)%points.length]))<2e-5)) return null;
  const at=i=>m.v.length+i%points.length;
  let faces=[], split=0;
  for (let i=0;i<loop.length;i++) {
    // Each sector starts at an existing connector from the border to the rim.
    if (i===Math.floor(loop.length/2)) split=faces.length;
    const j=(i+1)%loop.length;
    const ids=[loop[i],loop[j]], coords=[outer[i],outer[j]];
    for (let k=starts[i+1]??inner.length;k>=starts[i];k--) {
      ids.push(at(k)); coords.push(inner[k%inner.length]);
    }
    const triangles=sector(coords);
    if (!triangles) return null;
    for (const tri of triangles) faces.push(tri.map(k=>ids[k]));
  }
  const rim=points.map((_,i)=>at(i));
  if (hole) {
    const vertex=i=>i<m.v.length?m.v[i]:points[i-m.v.length];
    const stored=storedPoints(vertex);
    if (positiveTriangles(faces,stored,n)) faces=compactPlanarBand(faces,vertex,stored,n,split);
  } else faces.push(rim);
  const all=m.faces.filter((_,i)=>!selected.has(i)).concat(faces);
  if (!validLinks(all,new Set([...loop,...rim]))) return null;
  return {remove:selected,retire:inside,points,faces,groups:faces.map(()=>id),outer,inner};
}
