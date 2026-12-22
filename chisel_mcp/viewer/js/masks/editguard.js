// SPDX-License-Identifier: AGPL-3.0-or-later
// A polygon guard refers to cage edges and face IDs. Never infer it from colour.
import { edgeKey } from './selectpath.js';
import { groupIds } from './facegroups.js';

export function guarded(m, guard=m.edit_guard) {
  const edges = new Set(), points = new Set();
  const add=(a,b)=>{edges.add(edgeKey(a,b));points.add(a);points.add(b);};
  for (const [a,b] of guard?.edges || []) add(a,b);
  if (guard?.groups.length) {
    const groups=new Set(guard.groups), ids=groupIds(m) || m.face_groups;
    m.faces.forEach((f,i)=>{
      if (groups.has(ids[i])) f.forEach((a,k)=>add(a,f[(k+1)%f.length]));
    });
  }
  return {edges,points};
}

export function bevelTargets(m, keys) {
  const points=guarded(m).points;
  return new Set([...keys].filter(k=>(!m.isolation || m.isolation.e.has(k)) && !k.split(',').some(v=>points.has(Number(v)))));
}

export function guardConflict(m, guard=m.edit_guard) {
  if (!guard) return false;
  const {points}=guarded(m,guard);
  return m.modifiers?.some(row=>row.edges.some(([a,b])=>points.has(a)||points.has(b))) || false;
}

// Check exact loops of protected groups, including the ordered edge endpoints.
// Only native bevel can supply a reliable remap. Reject ambiguous renumbering.
export function guardIntact(before, after, map=null) {
  const guard=before.edit_guard;
  if (!guard) return true;
  const at=i=>map ? map[i] : i;
  for (const i of guarded(before).points) {
    if (at(i)==null || !after.v[at(i)] || before.v[i].distanceToSquared(after.v[at(i)])!==0) return false;
  }
  const sides=new Set(), loops=new Set(), ids=groupIds(after) || after.face_groups;
  after.faces.forEach((f,i)=>{
    f.forEach((a,k)=>sides.add(edgeKey(a,f[(k+1)%f.length])));
    if (guard.groups.includes(ids[i])) loops.add(ids[i]+':'+f);
  });
  if (guard.edges.some(([a,b])=>!sides.has(edgeKey(at(a),at(b))))) return false;
  const old=groupIds(before) || before.face_groups;
  for (let i=0;i<before.faces.length;i++) {
    if (!guard.groups.includes(old[i])) continue;
    const f=before.faces[i].map(at);
    if (!f.some((_,k)=>loops.delete(old[i]+':'+f.slice(k).concat(f.slice(0,k))))) return false;
  }
  return !loops.size;
}

export function preserveBevel(m,r) {
  if (!m.edit_guard) return true;
  for (const i of guarded(m).points) {
    const p=r.v[r.vmap[i]], q=m.v[i];
    // BMesh stores float32. Do not accept a shifted or replaced endpoint.
    if (!p || r.ambiguous_v?.includes(i) ||
        !['x','y','z'].every(k=>Math.fround(p[k])===Math.fround(q[k]))) return false;
    p.copy(q);
  }
  return guardIntact(m,r,r.vmap);
}
