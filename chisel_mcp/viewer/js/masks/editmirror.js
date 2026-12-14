// SPDX-License-Identifier: AGPL-3.0-or-later
// Free Edit never turns the legacy, persisted symmetry constraint on or off.
import { mk } from '../scene.js';
import { freeMesh } from './workmode.js';
import { incidence, validLinks } from './polygeometry.js';
import { groupIds } from './facegroups.js';

const previews = new WeakSet();
const frames = new WeakMap();
export const mirrorFrame = m => frames.get(m) || {id:'',axis:'X'};
export function referenceAllowed(m,ref) {
  if (!ref || !freeMesh(ref) || ref.mirror || !ref.object_origin) return false;
  const seen=new Set([m.id]);
  for (let r=ref; r;) {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    const id=frames.get(r)?.id;
    if (!id) break;
    r=mk.list.find(item=>item.id===id);
  }
  return true;
}

export function setMirrorFrame(m,id,axis) {
  if (!freeMesh(m) || !['X','Y','Z'].includes(axis)) return false;
  if (id && !referenceAllowed(m,mk.list.find(r=>r.id===id))) return false;
  frames.set(m,{id,axis});
  return true;
}

// Local Blender axes are columns of the object's rotation. Convert the
// selected normal to Three's Y-up coordinates. Only the base frame is read.
export function mirrorPlaneFor(m) {
  const {id,axis}=mirrorFrame(m);
  const ref=id ? mk.list.find(r=>r.id===id) : m;
  if (id && !referenceAllowed(m,ref)) return null;
  const [a,b,c]=ref.object_origin || [0,0,0];
  const [w,i,j,k]=ref.object_rotation || [1,0,0,0];
  const [x,u,y]={
    X:[1-2*(j*j+k*k),2*(i*j+w*k),2*(i*k-w*j)],
    Y:[2*(i*j-w*k),1-2*(i*i+k*k),2*(j*k+w*i)],
    Z:[2*(i*k+w*j),2*(j*k-w*i),1-2*(i*i+j*j)],
  }[axis];
  return {x,y,z:-u,d:x*a+u*b+y*c,ref};
}
export const mirrorVisible = m => freeMesh(m) && previews.has(m);
export function showMirror(m, on) {
  if (on && freeMesh(m)) previews.add(m);
  else previews.delete(m);
}

// Append the opposite half. Reuse only exact on-plane seam points. Never flatten,
// cut away the other half, or guess how to weld an overlapping result.
export function mirroredPatch(m) {
  if (!freeMesh(m) || m.mirror || m.mir.some((j,i)=>j!==i))
    throw Error('Gespeicherte Spiegelbindung bleibt erhalten.');
  if (!m.faces.length || m.smooth || m.straight || m.rigid?.some(i=>i>=0) || m.cutVerts?.size || m.form_rules)
    throw Error('Spiegeln braucht ein freies Netz ohne Formbindungen oder Schnittufer.');
  const v=m.v.slice(), seam=new Set();
  const plane=mirrorPlaneFor(m);
  if (!plane) throw Error('Spiegelbezug fehlt. Bitte neu wählen.');
  const {x,y,z,d}=plane;
  let sign=0;
  const twin=m.v.map((p,i)=>{
    const dx=x*p.x+y*p.y+z*p.z-d;
    if (Math.abs(dx)<1e-12) { seam.add(i); return i; }
    if (!Number.isFinite(p.x) || Math.abs(dx)<=0.000005 || (sign && Math.sign(dx)!==sign))
      throw Error('Zum Anwenden muss das Netz auf einer Seite der Spiegelachse liegen. Nahtpunkte exakt auf die Achse setzen.');
    sign=Math.sign(dx);
    const q=p.clone(); q.x-=2*dx*x; q.y-=2*dx*y; q.z-=2*dx*z;
    return v.push(q)-1;
  });
  const faces=m.faces.concat(m.faces.map(f=>f.map(i=>twin[i]).reverse()));
  const bad=()=>{throw Error('Die Spiegelnaht würde überlappende oder unverbundene Flächen erzeugen.');};
  if (!sign || m.faces.some(f=>f.every(i=>seam.has(i))) || !validLinks(faces,seam)) bad();
  for (const uses of incidence(faces).values())
    if (uses.length>2 || (uses.length===2 && uses[0].a===uses[1].a)) bad();
  const modifiers=(m.modifiers||[]).map(mod=>{
    const extra=mod.edges.filter(([a,b])=>!seam.has(a)||!seam.has(b)).map(([a,b])=>[twin[a],twin[b]]);
    return {...mod,edges:mod.edges.concat(extra)};
  });
  const ids=groupIds(m);
  return {verts:v.map(p=>[p.x,-p.z,p.y]),faces,mir:v.map((_,i)=>i),
    face_groups:ids.concat(ids),modifiers};
}
