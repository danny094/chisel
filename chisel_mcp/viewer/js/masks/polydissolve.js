// SPDX-License-Identifier: AGPL-3.0-or-later
// Simplify a cage in original vertex IDs. For face dissolve, examine the
// replacement loop only, but count neighbours in the entire resulting mesh.
import { delta, dot, cross, length, incidence, plane, validLinks } from './polygeometry.js';
import { edgeKey } from './selectpath.js';
import { interiorDiagonal } from './triangulate.js';

function between(a,b,c) {
  const u=delta(b,a), v=delta(c,b);
  return dot(u,v)>0 && length(cross(u,v))<=1e-8*length(u)*length(v);
}

function protectedVertices(m) {
  const keep=new Set([...(m.cutVerts || []), ...(m.smooth?.points || [])]);
  m.rigid?.forEach((id,i)=>{ if (id>=0) keep.add(i); });
  m.mir?.forEach((j,i)=>{ if (i!==j) { keep.add(i); keep.add(j); } });
  for (const mod of m.modifiers || []) for (const [a,b] of mod.edges) { keep.add(a); keep.add(b); }
  const r=m.form_rules;
  if (r) {
    for (const line of r.lines) for (const i of line) keep.add(i);
    for (const f of [...r.free,...r.planes.flat()]) for (const i of m.faces[f]) keep.add(i);
  }
  return keep;
}

// Refuse a new chord across the exterior, a third point, or a folded face.
// Collinear chains need no projection and also work on non-planar neighbours.
function safeLoop(m,f,drop) {
  let loop=f;
  for (const i of f) {
    if (!drop.has(i)) continue;
    if (loop.length<=3) return false;
    const k=loop.indexOf(i), a=(k+loop.length-1)%loop.length, b=(k+1)%loop.length;
    if (!between(m.v[loop[a]],m.v[i],m.v[loop[b]])) {
      const vs=loop.map(j=>m.v[j]);
      if (!plane(vs) || !interiorDiagonal(vs.map(p=>[p.x,-p.z,p.y]),Math.min(a,b),Math.max(a,b))) return false;
    }
    loop=loop.filter(j=>j!==i);
  }
  return true;
}

export function dissolveVertices(m,selected,patch=null) {
  const automatic=!!patch;
  const faces=automatic ? m.faces.filter((_,i)=>!patch.remove.has(i)).concat(patch.faces) : m.faces;
  const candidates=automatic ? patch.faces[0] : selected;
  const edges=incidence(faces), keep=protectedVertices(m);
  if (patch) {
    // Do not retire a modifier target in the interior of the patch.
    if ([...patch.retire].some(i=>keep.has(i)) ||
        m.modifiers?.some(mod=>mod.edges.some(([a,b])=>!edges.has(edgeKey(a,b))))) return null;
    if (!selected) return patch;
  }
  const neighbours=new Map();
  for (const uses of edges.values()) {
    const {a,b}=uses[0];
    if (!neighbours.has(a)) neighbours.set(a,[]);
    if (!neighbours.has(b)) neighbours.set(b,[]);
    neighbours.get(a).push(b); neighbours.get(b).push(a);
  }
  const drop=new Set();
  for (const i of candidates) {
    const pair=neighbours.get(i);
    if (pair?.length!==2 || keep.has(i)) continue;
    const [a,b]=pair;
    if (automatic && !between(m.v[a],m.v[i],m.v[b])) continue;
    drop.add(i);
  }
  // A mixed manual selection is all-or-nothing. The optional pass can leave
  // corners, junctions and protected vertices in the boundary.
  if (!drop.size || (!automatic && drop.size!==selected.size)) return patch;
  const reduced=[], touched=new Set(), shortcuts=new Map();
  for (const f of faces) {
    if (!f.some(i=>drop.has(i))) { reduced.push(f); continue; }
    if (!safeLoop(m,f,drop)) return patch;
    const next=f.filter(i=>!drop.has(i));
    reduced.push(next);
    for (let k=0;k<f.length;k++) {
      const a=f[k], mid=f[(k+1)%f.length];
      if (drop.has(a) || !drop.has(mid)) continue;
      const chain=[];
      let j=(k+1)%f.length;
      while (drop.has(f[j])) { chain.push(f[j]); j=(j+1)%f.length; }
      const b=f[j], key=edgeKey(a,b);
      if (a===b || edges.has(key) || length(delta(m.v[a],m.v[b]))===0) return patch;
      if (automatic && chain.some(i=>!between(m.v[a],m.v[i],m.v[b]))) return patch;
      const signature=(a<b ? chain : chain.reverse()).join(',');
      if (shortcuts.has(key) && shortcuts.get(key)!==signature) return patch;
      shortcuts.set(key,signature);
      touched.add(a); touched.add(b);
      for (const i of chain) touched.add(i);
    }
  }
  if (!validLinks(faces,touched) || !validLinks(reduced,touched)) return patch;
  const plan=patch || {remove:new Set(),points:[],faces:[],groups:[],retire:new Set()};
  return {...plan,retire:new Set([...plan.retire,...drop]),simplified:drop.size};
}
