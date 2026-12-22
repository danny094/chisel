// SPDX-License-Identifier: AGPL-3.0-or-later
// Visibility is a projection of the *full* native result, never an input to BMesh.
import { groupIds } from './facegroups.js';
import { edgeKey } from './selectpath.js';

const sameLoop=(a,b)=>a.length===b.length && b.some((_,k)=>a.every((v,i)=>v===b[(i+k)%b.length]));
export function rowInScope(m,row) {
  return !m.isolation || row.edges.every(([a,b])=>m.isolation.e.has(edgeKey(a,b)));
}

// Reject uncertain provenance. Only faces incident on target endpoints may be
// rebuilt. All other loops, including hidden disconnected islands, must survive.
export function bevelScope(m,r,rows) {
  const scope=m.isolation;
  if (!scope) return null;
  const original=groupIds(m) || m.face_groups;
  if (!r.face_groups || r.face_groups.some(id=>!Number.isInteger(id)||id>2147483647) || r.ambiguous_f.length || r.ambiguous_v.length ||
      new Set(r.fmap).size!==m.faces.length || r.fmap.some(i=>i==null)) return null;
  const touched=new Set(), local=new Set();
  for (const row of rows) if (row.show!==false) for (const [a,b] of row.edges) {
    touched.add(a); touched.add(b);
    if (scope.e.has(edgeKey(a,b))) { local.add(a); local.add(b); }
  }
  const kept=new Set();
  for (let i=0;i<m.v.length;i++) {
    const j=r.vmap[i];
    if (j==null) { if (!touched.has(i)) return null; continue; }
    const p=r.v[j], q=m.v[i];
    if (!p || kept.has(j) || !['x','y','z'].every(k=>Math.abs(p[k]-q[k])<=.00000501)) return null;
    kept.add(j);
    if (p!==q) p.copy(q); // retain exact cage coordinates across the five-decimal wire format
  }
  const visible=new Set(), dim=new Set(), seeds=new Set();
  for (let i=0;i<m.faces.length;i++) {
    const f=m.faces[i], j=r.fmap[i], out=r.faces[j];
    if (!out || original[i]!==r.face_groups[j]) return null;
    const changed=!sameLoop(f.map(v=>r.vmap[v]),out);
    if (changed && !f.some(v=>touched.has(v))) return null;
    if (scope.f.has(i)) visible.add(j);
    else if (changed && f.some(v=>local.has(v))) dim.add(j);
    if (visible.has(j) || dim.has(j)) for (const v of out) if (!kept.has(v)) seeds.add(v);
  }
  // Follow only generated strips touching the visible patch, including intermediate segments.
  const links=new Map(), strips=[];
  for (const i of r.bevel_faces) for (const v of r.faces[i]) {
    if (kept.has(v)) continue;
    if (!links.has(v)) links.set(v,[]);
    links.get(v).push(i);
  }
  for (const v of seeds) for (const i of links.get(v)||[]) {
    if (visible.has(i)) continue;
    visible.add(i); strips.push(i);
    for (const k of r.faces[i]) if (!kept.has(k)) seeds.add(k);
  }
  return {visible,dim,strips};
}

// Only the exact native candidate checked above may cross the ordinary hidden-loop guard.
export function matchesBevel(m,before,proof) {
  const {result:r,row}=proof;
  return m.faces===r.faces && m.v===r.v && rowInScope(m,row) &&
    groupIds(m).every((id,i)=>id===r.face_groups[i]) &&
    !!bevelScope({...before,isolation:m.isolation,grouped:false},r,[row]);
}
