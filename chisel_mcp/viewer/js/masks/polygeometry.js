// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Polygon geometry in local viewer units. Planning never mutates a mask.
import { edgeKey } from './selectpath.js';

export const delta = (a,b) => ({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
export const dot = (u,v) => u.x*v.x + u.y*v.y + u.z*v.z;
export const cross = (u,v) => ({x:u.y*v.z-u.z*v.y,y:u.z*v.x-u.x*v.z,z:u.x*v.y-u.y*v.x});
export const length = v => Math.hypot(v.x,v.y,v.z);
export function center(points) {
  const c = {x:0,y:0,z:0};
  for (const v of points) { c.x+=v.x; c.y+=v.y; c.z+=v.z; }
  for (const k of ['x','y','z']) c[k]/=points.length;
  return c;
}
export function plane(points, storageError=0) {
  const c = center(points), offsets = points.map(p=>delta(p,c));
  const n = {x:0,y:0,z:0};
  let radius = 0;
  for (let i=0; i<offsets.length; i++) {
    const v = offsets[i], t = cross(v, offsets[(i+1)%points.length]);
    n.x+=t.x; n.y+=t.y; n.z+=t.z;
    radius = Math.max(radius,length(v));
  }
  const area = length(n);
  if (!(area > 1e-12)) return null;
  for (const k of ['x','y','z']) n[k]/=area;
  const eps = Math.max(1e-8,radius*1e-5);
  if (offsets.some(v=>Math.abs(dot(v,n))>Math.max(eps,storageError))) return null;
  // A fan around the mean is safe only if every wedge has positive area.
  const fan = offsets.every((v,i)=>dot(n,cross(v,offsets[(i+1)%points.length]))>eps*radius);
  return {n,c,area,eps,fan};
}

export function incidence(faces) {
  const table = new Map();
  faces.forEach((face,fi)=>face.forEach((a,i)=>{
    const b=face[(i+1)%face.length], key=edgeKey(a,b);
    if (!table.has(key)) table.set(key,[]);
    table.get(key).push({a,b,fi});
  }));
  return table;
}

// One oriented chain per component. Reject T branches, repeated vertices and conflicting winding.
export function chains(edges) {
  const next = new Map(), prev = new Set(), paths = [];
  for (const {a,b} of edges) {
    if (next.has(a) || prev.has(b) || a===b) return [];
    next.set(a,b); prev.add(b);
  }
  function walk(start) {
    const path=[start];
    while (next.has(path.at(-1))) {
      const a=path.at(-1);
      path.push(next.get(a)); next.delete(a);
    }
    paths.push(path);
  }
  for (const a of next.keys()) if (!prev.has(a)) walk(a);
  while (next.size) walk(next.keys().next().value);
  return paths;
}

// Require each touched vertex link to be a single open fan or a cycle.
export function validLinks(faces,touched) {
  const links = new Map();
  for (const face of faces) for (let i=0;i<face.length;i++) {
    const v=face[i];
    if (!touched.has(v)) continue;
    if (!links.has(v)) links.set(v,[]);
    links.get(v).push({a:face[(i+face.length-1)%face.length],b:face[(i+1)%face.length]});
  }
  for (const link of links.values()) if (chains(link).length!==1) return false;
  return true;
}
