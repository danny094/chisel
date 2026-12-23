// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';

// Viewport projection and curve-control picking. The caller owns all state,
// including the current support transform and the geometry being tested.
export function createCurvePicking({ canvas, camera, ray, support }) {
  function screen(local, rect = canvas.getBoundingClientRect()) {
    const pt = support().localToWorld(local.clone()).project(camera);
    return new THREE.Vector2(rect.left+(pt.x+1)*rect.width/2, rect.top+(1-pt.y)*rect.height/2);
  }

  function aim(e, offset) {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - (offset?.x ?? 0), y = e.clientY - (offset?.y ?? 0);
    ray.setFromCamera(new THREE.Vector2((x-r.left)*2/r.width-1, 1-(y-r.top)*2/r.height), camera);
  }

  function hit(e, offset) {
    aim(e, offset);
    return ray.intersectObject(support(), false)[0];
  }

  function closest(items, e, position, radius=11) {
    const p = new THREE.Vector2(e.clientX,e.clientY);
    let index = -1;
    const rect = canvas.getBoundingClientRect();
    items.forEach((item,i) => {
      const distance = screen(position(item),rect).distanceTo(p);
      if (distance < radius) { index = i; radius = distance; }
    });
    return index;
  }

  function pickSegment(e, drawable) {
    const p = new THREE.Vector2(e.clientX,e.clientY);
    let best = 13, result = null;
    const rect = canvas.getBoundingClientRect();
    drawable.forEach((curve,index) => {
      for (let k=1;k<curve.length;k++) {
        const a=screen(curve[k-1],rect), delta=screen(curve[k],rect).sub(a);
        const t=THREE.MathUtils.clamp(p.clone().sub(a).dot(delta)/Math.max(1e-10,delta.lengthSq()),0,1);
        const d=p.distanceTo(a.addScaledVector(delta,t)), u=(k-1+t)/(curve.length-1);
        if (d<best && u>0.045 && u<0.955) { best=d; result={index,u}; }
      }
    });
    return result;
  }
  return { screen, aim, hit, closest, pickSegment };
}
