// SPDX-License-Identifier: AGPL-3.0-or-later
// Reuse the mask renderer without changing the real tint, its weights or its toggle.
import {sm} from '../mesh.js';
import {protection,clearProtection} from '../brushmask.js';
let surface,original,key;
export function showTarget(mid,targets){
  if(key===mid||!targets?.[mid])return;
  clearTarget();
  original=sm.mask?.tint.visible;
  if(sm.mask)sm.mask.tint.visible=false;
  surface={mesh:sm.mesh,count:sm.count};
  const bits=Float32Array.from(atob(targets[mid]),ch=>ch.charCodeAt(0)/100);
  protection(surface,bits,true);
  key=mid;
}
export function clearTarget(){
  if(!surface)return;
  clearProtection(surface);
  if(sm.mask&&original!=null)sm.mask.tint.visible=original;
  surface=key=null;
}
