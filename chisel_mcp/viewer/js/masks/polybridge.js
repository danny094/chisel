// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { edgeKey } from './selectpath.js';
import { groupId } from './facegroups.js';
import { chains, cross, delta, dot, incidence, plane, validLinks } from './polygeometry.js';

// Project._check_net rounds each coordinate to 10 µm. Allow at most
// two half-cell diagonals for quantized points. Do not flatten vertices.
function rimPlane(points) {
  const rounded=points.every(p=>[p.x,p.y,p.z].every(x=>Math.abs(x-Math.round(x*1e5)/1e5)<1e-12));
  return plane(points,rounded?Math.sqrt(3)*1e-5:0);
}

function boundary(m,selected) {
  const table=incidence(m.faces), edges=[];
  for (const key of selected) {
    const uses=table.get(key);
    if (uses?.length!==1) return null;
    edges.push(uses[0]);
  }
  return {table,paths:chains(edges)};
}

// Validate existing sides too. In a one-quad gap both end connectors
// already exist. Each can accept exactly one, oppositely wound neighbour.
function fits(m,table,face,p) {
  for (let k=0;k<face.length;k++) {
    const a=face[k], b=face[(k+1)%face.length];
    const uses=table.get(edgeKey(a,b));
    if (!uses) continue;
    if (uses.length!==1 || uses[0].a!==b) return false;
    // Existing neighbours contribute winding and orientation only.
    const adjacent=plane(m.faces[uses[0].fi].map(i=>m.v[i]),Infinity);
    if (!adjacent || dot(adjacent.n,p.n)<-.999999) return false;
  }
  return true;
}

function append(m,faces) {
  if (!validLinks([...m.faces,...faces],new Set(faces.flat()))) return null;
  const used=new Set(m.faces.map(groupId));
  let id=7;
  while (used.has(id)) id++;
  return {remove:new Set(),points:[],faces,groups:faces.map(()=>id)};
}

// A single connected path, irrespective of the stored orientation of loose edges.
function fillPath(m,selected,table) {
  const wires=new Set((m.wires||[]).map(e=>e.join(','))), adj=new Map();
  for (const id of selected) {
    if (table.get(id)?.length!==1 && !wires.has(id)) return null;
    const [a,b]=id.split(',').map(Number);
    for (const [u,v] of [[a,b],[b,a]]) {
      if (!adj.has(u)) adj.set(u,[]);
      if (adj.get(u).push(v)>2) return null;
    }
  }
  const ends=[...adj.keys()].filter(i=>adj.get(i).length===1);
  if (ends.length && (ends.length!==2 || selected.size!==3)) return null;
  const path=[ends[0] ?? adj.keys().next().value];
  while (path.length<adj.size) {
    const next=adj.get(path.at(-1)).find(i=>!path.includes(i));
    if (next==null) return null;
    path.push(next);
  }
  if (m.faces.some(f=>f.length===path.length && f.every(v=>adj.has(v)))) return null;
  return path;
}

// One explicit planar rim, one n-gon. Require one complete, non-crossing
// turn around the centre, including rims with subdivided straight sides.
export function fill(m,selected) {
  if (selected.size<3 || selected.size>64) return null;
  const table=incidence(m.faces), f=fillPath(m,selected,table);
  if (!f) return null;
  let p=rimPlane(f.map(i=>m.v[i]));
  if (!p?.fan) return null;
  if (!fits(m,table,f,p)) {
    f.reverse();
    p=rimPlane(f.map(i=>m.v[i]));
    if (!p?.fan || !fits(m,table,f,p)) return null;
  }
  const rays=f.map(i=>delta(m.v[i],p.c));
  let turn=0;
  for (const [i,u] of rays.entries()) {
    const v=rays[(i+1)%rays.length];
    turn+=Math.atan2(dot(p.n,cross(u,v)),dot(u,v));
  }
  if (Math.abs(turn-2*Math.PI)>1e-6) return null;
  return append(m,[f]);
}

// Two consistently wound open banks or two matching closed border loops.
// Rotate a loop's correspondence only, never reverse a face or remove a cap.
export function bridge(m,selected) {
  if (selected.size<2) return null;
  const border=boundary(m,selected);
  if (!border) return null;
  const {table,paths}=border;
  if (paths.length!==2) return null;
  const [left,right]=paths;
  right.reverse();
  const closed=left[0]===left.at(-1), n=left.length-1;
  if ((right[0]===right.at(-1))!==closed || left.length!==right.length) return null;
  // Keep cyclic matching bounded on dense masks.
  if (closed && n>256) return null;
  let start=0, best=Infinity;
  for (let offset=0;offset<(closed?n:1);offset++) {
    let cost=0;
    for (let i=0;i<n;i++) {
      const d=delta(m.v[left[i]],m.v[right[(i+offset)%n]]);
      cost+=dot(d,d);
    }
    if (cost<best) {start=offset;best=cost;}
  }
  const at=i=>right[closed?(start+i)%n:i];
  const faces=[];
  for (let i=0;i<=n;i++) {
    if ((closed || (i>0 && i<n)) && table.has(edgeKey(left[i],at(i)))) return null;
    if (i===n) break;
    const a=left[i], b=left[i+1], c=at(i), d=at(i+1);
    const f=[b,a,c,d], q=rimPlane(f.map(j=>m.v[j]));
    if (!q?.fan || dot(delta(m.v[b],m.v[a]),delta(m.v[d],m.v[c]))<=0) return null;
    if (!fits(m,table,f,q)) return null;
    faces.push(f);
  }
  return append(m,faces);
}
