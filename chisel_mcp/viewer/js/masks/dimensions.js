// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Read-only measurement candidates. Only use true straight spans of visible groups.
import { groupColor, groupId } from './facegroups.js';
import { cross, delta, dot, length } from './polygeometry.js';

const neutral='#dededc';
export function edgeMeasure(m,hover) {
  const face=m.faces[hover?.face];
  const edge=hover?.edge;
  if (!face && !edge) return [];
  const a=edge?.a ?? face[0], b=edge?.b ?? face[1];
  if (!m.v[a] || !m.v[b]) return [];
  return [{a:m.v[a],b:m.v[b],color:face?groupColor(face):neutral}];
}

export function overview(m,camera) {
  // Pick the longest contiguous straight run per principal direction. A change
  // of group makes the combined measurement neutral. Never bridge a gap.
  const spans=new Map(), seen=new Set();
  for (const face of m.faces) {
    const a=m.v[face[0]];
    let front=false;
    for (let k=1;k<face.length-1;k++) {
      const n=cross(delta(m.v[face[k]],a),delta(m.v[face[k+1]],a));
      if (length(n)>1e-12) { front=dot(n,delta(camera,a))>0; break; }
    }
    if (!front) continue;
    face.forEach((id,i)=>{
      const j=face[(i+1)%face.length], key=id<j?id+','+j:j+','+id;
      if (seen.has(key)) return;
      seen.add(key);
      const p=m.v[id], q=m.v[j], d=delta(p,q);
      const axes=['x','y','z'].filter(k=>Math.abs(d[k])>1e-7);
      if (axes.length!==1) return;
      const axis=axes[0], line=axis+['x','y','z'].filter(k=>k!==axis).map(k=>p[k].toFixed(7)).join('/');
      if (!spans.has(line)) spans.set(line,[]);
      const [a,b]=p[axis]<q[axis]?[p,q]:[q,p];
      spans.get(line).push({a,b,axis,id:groupId(face),color:groupColor(face)});
    });
  }
  const best=new Map();
  for (const list of spans.values()) {
    const {axis}=list[0];
    let run=null;
    for (const seg of list.sort((a,b)=>a.a[axis]-b.a[axis])) {
      if (run && run.b===seg.a) {
        run.b=seg.b;
        if (run.id!==seg.id) run.color=neutral;
      } else run={...seg};
      const size=run.b[axis]-run.a[axis];
      const old=best.get(axis);
      if (!old || size>old.size || (size===old.size && run.a.distanceTo(camera)<old.a.distanceTo(camera))) {
        best.set(axis,{...run,size});
      }
    }
  }
  return [...best.values()];
}
