// SPDX-License-Identifier: AGPL-3.0-or-later
// Right-click is decided on release, even on platforms that send contextmenu first.
import { renderer, vp } from './scene.js';

const canvas = renderer.domElement;
const modified = e => e.ctrlKey || e.shiftKey || e.metaKey || e.altKey;
const routes = [];
let press, suppress = false;
export function viewportMenu(context, close, open) {
  routes.push({context, close, open});
}
function sample(e) {
  const moved = s => Math.hypot(s.clientX-press.x, s.clientY-press.y) > 4;
  press.dragged ||= moved(e) || !!e.getCoalescedEvents?.().some(moved);
}
function take() {
  const p = press;
  press = null;
  return p;
}
function cancel(e) {
  if (!press || (e.pointerId != null && e.pointerId !== press.id)) return;
  const p = take();
  // OrbitControls owns capture; finish its interaction too on blur/Escape.
  if (e.type !== 'pointercancel') {
    canvas.dispatchEvent(new PointerEvent('pointercancel', {pointerId:p.id,pointerType:p.type,button:2}));
    if (canvas.hasPointerCapture(p.id)) canvas.releasePointerCapture(p.id);
  }
}
vp.addEventListener('pointerdown', e => {
  if (press) return;
  suppress = false;
  if (e.target!==canvas || e.button!==2 || modified(e) || !e.isPrimary || e.pointerType==='touch') return;
  for (const route of routes) {
    const key = route.context();
    if (!key) continue;
    route.close();
    suppress = true;
    press = {route,key,id:e.pointerId,type:e.pointerType,x:e.clientX,y:e.clientY};
    // Leave the existing OrbitControls PAN mapping and its projection math intact.
    return;
  }
},true);
vp.addEventListener('contextmenu', e => {
  if (suppress && e.button===2 && e.target===canvas) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
},true);
vp.addEventListener('pointermove', e => {
  if (!press || e.pointerId!==press.id) return;
  sample(e);
  if (!press.dragged) e.stopPropagation();
},true);
window.addEventListener('pointerup', e => {
  if (!press || press.id!==e.pointerId) return;
  sample(e);
  const p = take();
  if (p.dragged || modified(e) || e.button!==2 || p.route.context()!==p.key ||
      e.target!==canvas || document.elementFromPoint(e.clientX,e.clientY)!==canvas) return;
  p.route.open(e);
},true);
window.addEventListener('pointercancel',cancel,true);
window.addEventListener('blur',cancel);
canvas.addEventListener('lostpointercapture',cancel);
window.addEventListener('keydown',e=>{
  if (press && e.key==='Escape') { cancel(e);e.preventDefault();e.stopImmediatePropagation(); }
},true);
