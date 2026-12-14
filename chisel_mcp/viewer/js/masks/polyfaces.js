// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { groupId } from './facegroups.js';
import { chains, delta, dot, incidence, plane, validLinks } from './polygeometry.js';

export function poke(m, selected) {
  const points=[], faces=[], groups=[];
  if (m.v.length+selected.size>20000) return null;
  for (const fi of selected) {
    const f=m.faces[fi], p=plane(f.map(i=>m.v[i]));
    if (!p?.fan) return null;
    const id=m.v.length+points.length;
    points.push(p.c);
    f.forEach((a,i)=>{
      faces.push([a,f[(i+1)%f.length],id]);
      groups.push(groupId(f));
    });
  }
  return {remove:selected,points,faces,groups};
}

export function region(m, selected) {
  const source=[...selected].map(i=>m.faces[i]);
  const inside = new Set(source.flat()), border=[];
  for (const edges of incidence(source).values()) {
    if (edges.length===1) border.push(edges[0]);
    else if (edges.length!==2 || edges[0].a!==edges[1].b) return null;
  }
  const paths=chains(border);
  if (paths.length!==1 || paths[0][0]!==paths[0].at(-1)) return null;
  const loop=paths[0].slice(0,-1), p=plane(loop.map(i=>m.v[i]));
  if (!p) return null;
  // All selected polygons must tile the same oriented plane. Do not absorb a hole or back cap.
  let sum=0;
  for (const face of source) {
    const points=face.map(i=>m.v[i]), q=plane(points);
    if (!q || dot(q.n,p.n)<.999999 || points.some(v=>Math.abs(dot(delta(v,p.c),p.n))>p.eps)) return null;
    sum+=q.area;
  }
  if (Math.abs(sum-p.area)>p.area*1e-5) return null;
  for (const i of loop) inside.delete(i);
  const kept=m.faces.filter((_,i)=>!selected.has(i));
  if (kept.some(f=>f.some(i=>inside.has(i)))) return null;
  if (!validLinks([...kept,loop],new Set(loop))) return null;
  return {loop,inside,p};
}

export function dissolve(m, selected) {
  if (selected.size<2) return null;
  const r=region(m,selected);
  if (!r || r.loop.length>64) return null;
  const id=groupId(m.faces[selected.values().next().value]);
  // One face cannot carry two group IDs. Require a common group for this operation.
  if ([...selected].some(i=>groupId(m.faces[i])!==id)) return null;
  return {remove:selected,retire:r.inside,faces:[r.loop],groups:[id],points:[]};
}
