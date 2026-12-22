// SPDX-License-Identifier: AGPL-3.0-or-later
// One evaluated cage per source/reference revision. No geometry or weld decisions in JS.
import { api, ui } from '../core.js';
import { mk } from '../scene.js';
import { changingGeometry } from './workmode.js';
import { mirrorFrame, mirrorPlaneFor, mirrorVisible } from './editmirror.js';

const checks = new WeakMap();
const rev = m => m.changed || m.created;
export function describe(m) {
  const plane = mirrorPlaneFor(m);
  if (!plane) return null;
  const {id,axis,bisect,flip,distance} = mirrorFrame(m);
  return {id:m.id, revision:rev(m), ref:id, referenceRevision:rev(plane.ref),
    axis,bisect,flip,distance,scope:ui.state?.reference_scope};
}
function blocked(m,input) {
  if (!input) return 'mirror_stale';
  if (m.isolation) return 'mirror_hidden';
  if (input.distance==null) return 'mirror_distance';
  if (m.unsavedEdit || mirrorPlaneFor(m).ref.unsavedEdit) return 'mirror_stale';
  if (changingGeometry(mk) || mk.pending || mk.presetHidden) return 'mirror_busy';
  return '';
}
function current(m) {
  const check=checks.get(m);
  if (!check || !mirrorVisible(m) || mk.sel!==m.id) return;
  const input=describe(m);
  if (!blocked(m,input) && check.key===JSON.stringify(input)) return check;
}
export const mirrorResult = m => current(m)?.result;
export function presented(m) {
  const result=mirrorResult(m);
  return result && mk.views.get(m.id)?.userData.mirrorResult===result ? result : null;
}
export function invalidate(m) {
  checks.delete(m);
  mk.dirty.add(m.id);
}
export function checkMirror(m,refresh) {
  if (!mirrorVisible(m)) {
    if (checks.has(m)) invalidate(m);
    return {};
  }
  const input=describe(m), problem=blocked(m,input);
  if (problem) {
    if (checks.has(m) && !mk.joinPending) invalidate(m);
    return {problem};
  }
  const old=current(m);
  if (old) return old;
  const check={key:JSON.stringify(input)};
  checks.set(m,check);
  mk.dirty.add(m.id);
  api('/api/masks/mirror',{method:'POST',body:check.key}).then(result=>{
    check.result=result;
  }).catch(err=>{check.problem=err.message;}).finally(()=>{
    if (current(m)!==check) return;
    mk.dirty.add(m.id);
    refresh();
  });
  return check;
}
