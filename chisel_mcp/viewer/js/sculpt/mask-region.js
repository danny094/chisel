// SPDX-License-Identifier: AGPL-3.0-or-later
// Box and circle refine the visible side of the draft in screen space.
import * as THREE from 'three';
import { camera, renderer } from '../scene.js';
import { sm } from './mesh.js';
import { sc, pushUndo } from './state.js';
import { paintProtection } from './brushmask.js';

let drag;
function area(d, e) {
  const x = e.clientX, y = e.clientY;
  const r = Math.hypot(x-d.x, y-d.y);
  return d.circle ? [d.x-r,d.y-r,2*r,2*r] :
    [Math.min(x,d.x),Math.min(y,d.y),Math.abs(x-d.x),Math.abs(y-d.y)];
}

function apply(d,e) {
  const [x,y,w,h] = area(d,e);
  const rect = renderer.domElement.getBoundingClientRect();
  const v = new THREE.Vector3(), ndc = v.clone(), ray = new THREE.Raycaster();
  ray.firstHitOnly = true;
  const value = d.remove ? 0 : Math.fround(sm.draft.weight);
  const ids = [];
  for (let i=0; i<sm.count; i++) {
    if (sm.mask.bits[i] === value) continue;
    v.fromArray(sm.pos, 3*i).applyMatrix4(sm.mesh.matrixWorld);
    ndc.copy(v).project(camera);
    if (Math.abs(ndc.z)>1 || Math.abs(ndc.x)>1 || Math.abs(ndc.y)>1) continue;
    const px = rect.left+(ndc.x+1)*rect.width/2, py = rect.top+(1-ndc.y)*rect.height/2;
    if (px<x || px>x+w || py<y || py>y+h || (d.circle && Math.hypot(px-d.x,py-d.y)>w/2)) continue;
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObject(sm.mesh,false)[0];
    if (!hit || hit.distance+1e-6 >= v.distanceTo(ray.ray.origin)) ids.push(i);
  }
  if (!ids.length) return;
  pushUndo(true);
  paintProtection(sm,ids,value);
  sc.onChange?.();
}

export function cancelArea() {
  drag?.el.remove();
  drag = null;
}

window.addEventListener('pointerdown', e => {
  if (sm.look?.opacity === 0 || !sm.draft || sm.draft.mode==='brush' || sc.busy || e.button!==0 || e.target!==renderer.domElement) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  cancelArea();
  const el = document.createElement('div');
  el.className = 'scMaskArea';
  document.body.append(el);
  drag = {el, x:e.clientX, y:e.clientY, id:e.pointerId, circle:sm.draft.mode==='circle', remove:e.altKey};
  if (drag.circle) el.style.borderRadius='50%';
  renderer.domElement.setPointerCapture(e.pointerId);
},true);
for (const event of ['pointermove','pointerup','pointercancel','lostpointercapture']) {
  window.addEventListener(event, e => {
    if (!drag || e.pointerId!==drag.id) return;
    if (event==='pointermove') {
      const [x,y,w,h] = area(drag,e);
      Object.assign(drag.el.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
    } else {
      const d = drag;
      cancelArea();
      if (event==='pointerup' && sm.look?.opacity !== 0 && sm.draft && !sc.busy) apply(d,e);
    }
  },true);
}
