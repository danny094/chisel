// SPDX-License-Identifier: AGPL-3.0-or-later
// Free Edit never turns the legacy, persisted symmetry constraint on or off.
import { mk } from '../scene.js';
import { freeMesh } from './workmode.js';

const previews = new WeakSet();
const frames = new WeakMap();
export const mirrorFrame = m => frames.get(m) || {id:'',axis:'X',bisect:false,flip:false,distance:1};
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

export function setMirrorFrame(m,id,axis,options={}) {
  if (!freeMesh(m) || !['X','Y','Z'].includes(axis)) return false;
  if (id && !referenceAllowed(m,mk.list.find(r=>r.id===id))) return false;
  frames.set(m,{...mirrorFrame(m),...options,id,axis});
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
