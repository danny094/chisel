// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { vp } from '../scene.js';
import { AXIS_COLOR } from './axis.js';
import { screenOf } from './pick.js';

let layer;
function marker(tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
  layer.append(el);
}
export function clearTransformPreview() { layer?.remove(); layer = null; }
export function transformPreview(base, dest, target, axis, axisVector, blocked, reference, edge) {
  if (!layer) {
    layer = document.createElementNS('http://www.w3.org/2000/svg','svg');
    Object.assign(layer.style,{position:'absolute',inset:'0',width:'100%',height:'100%',pointerEvents:'none',overflow:'hidden'});
    layer.setAttribute('aria-hidden','true');
    vp.append(layer);
  }
  layer.replaceChildren();
  const rect = layer.getBoundingClientRect();  // screenOf gives page pixels: measured from the layer itself (vp has a border)
  const xy = p => { const [x,y] = screenOf(p); return [x-rect.left,y-rect.top]; };
  if (reference) {
    const points = reference.points.map(p => xy(p).join(',')).join(' ');
    marker('polygon',{points,fill:'#55bfff','fill-opacity':.18,stroke:'#55bfff'});
  }
  if (edge) {
    const [x1,y1] = xy(edge.a), [x2,y2] = xy(edge.b);
    marker('line',{x1,y1,x2,y2,stroke:blocked?'#ff6052':'#ffa459','stroke-width':3});
  }
  const [x,y] = xy(base);
  if (axisVector) {
    const [ax,ay] = xy(base.clone().addScaledVector(axisVector,.001));
    const length = Math.hypot(ax-x,ay-y);
    if (length > 1e-5) {
      const scale = Math.hypot(rect.width,rect.height)/length;
      marker('line',{x1:x-(ax-x)*scale,y1:y-(ay-y)*scale,x2:x+(ax-x)*scale,y2:y+(ay-y)*scale,stroke:AXIS_COLOR[axis] || '#6be3c7',opacity:.7});
    }
  }
  const [dx,dy] = xy(dest);
  marker('circle',{cx:dx,cy:dy,r:6,stroke:blocked?'#ff6052':'#fff',fill:'none','stroke-width':2});
  if (target) {
    const [tx,ty] = xy(target);
    marker('line',{x1:dx,y1:dy,x2:tx,y2:ty,stroke:'#ffd35a','stroke-dasharray':'3 3'});
    marker('path',{d:`M ${tx} ${ty-7} l 7 7 -7 7 -7 -7 Z`,stroke:'#ffd35a',fill:'none','stroke-width':2});
  }
}
