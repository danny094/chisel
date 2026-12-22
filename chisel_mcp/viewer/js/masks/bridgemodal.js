// SPDX-License-Identifier: AGPL-3.0-or-later
// Rims and the proposed quads live only in this modal. Selection stays untouched.
import { mk, renderer } from '../scene.js';
import { maskById } from './state.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { changingGeometry, freeMesh } from './workmode.js';
import { selectionFor } from './selection.js';
import { refreshSelection } from './selview.js';
import { pickBridgeEdge } from './pick.js';
import { edgeKey } from './selectpath.js';
import { bridgeStamp, rimFinder, manualRims, bridgePair } from './bridgerims.js';
import { commitPolygon } from './polygonedit.js';

const tr=s=>window.chiselT(s);
const count=n=>n+' '+tr(n===1?'Kante':'Kanten');
const turn='Ansicht leicht drehen, um den hinteren Rand zu wählen.';
const stale='Netz geändert. Überbrücken erneut starten.';

function display(md,reason='') {
  const a=md.first?.size, b=(md.second || md.hover)?.size;
  md.label=md.plan ? a+' + '+b+' · '+md.plan.faces.length+' '+(md.plan.faces.length===1?'Quad':'Quads')
    : a ? 'A · '+count(a)+(b?'   /   B · '+count(b):'') : b?'A · '+count(b):tr('Ersten Rand wählen');
  md.problem=!!reason;
  md.hint=tr(reason || (md.plan?'Vorschau':a?'Zweiten Rand wählen':b?'Klick zum Festlegen':'Auf eine Randkante zeigen'));
  refreshSelection(md.m);
}

function fresh(md) {
  return mk.modal===md && maskById(mk.sel)===md.m && mk.selMode==='e' && mk.tool==='edit' &&
    !mk.joinPending && !md.stale && md.stamp===bridgeStamp(md.m);
}
function expire(md) {
  md.stale=true;
  md.first=md.second=md.plan=md.hover=null;
  display(md,stale);
}

export function startBridge(m) {
  if (!freeMesh(m) || mk.selMode!=='e' || mk.tool!=='edit' || changingGeometry(mk)) return;
  const sel=selectionFor(m);
  const md=mk.modal={kind:'bridge',m,stamp:bridgeStamp(m),find:rimFinder(m),started:performance.now()};
  mk.pick=mk.hover=mk.pathPreview=null;
  mk.dirty.add(m.id);
  const pair=!sel?.loose?.size && manualRims(m,sel?.selected);
  let reason='';
  if (pair?.second) {
    const p=bridgePair(m,pair.first,pair.second);
    if (p.plan) Object.assign(md,pair,p);
    else reason=p.error;
  } else if (pair?.first) {
    const rim=md.find(pair.first.values().next().value);
    if (!rim.error && rim.keys.size===pair.first.size) md.first=rim.keys;
    else reason=rim.error;
  }
  maskStatus('');
  display(md,reason);
  updateMaskBar();
}

export function aimBridge(md,ev,click=false) {
  if (md.stale || md.plan || ev.target!==renderer.domElement || ev.timeStamp<md.started) return;
  const hit=ev.buttons && !click ? null : pickBridgeEdge(ev,md.m);
  const key=hit?.ambiguous ? '?' : hit ? edgeKey(hit.a,hit.b) : '';
  if (!click && key===md.hit) return;
  md.hit=key;
  if (!fresh(md)) return expire(md);
  md.hover=null;
  if (!key) return display(md,click?turn:'');
  if (key==='?') return display(md,turn);
  const rim=md.find(key);
  if (rim.error) return display(md,rim.error);
  const next=rim.keys;
  if (md.first===next) return display(md,'Dieser Rand ist schon gewählt. Wähle einen anderen.');
  md.hover=next;
  if (md.first && next.size!==md.first.size)
    return display(md,'Die Ränder brauchen gleich viele Kanten. B erneut wählen.');
  if (click) {
    if (!md.first) md.first=next;
    else {
      const pair=bridgePair(md.m,md.first,next);
      if (!pair.plan) return display(md,pair.error);
      md.second=next;
      md.plan=pair.plan;
    }
    md.hover=null;
  }
  display(md);
}

export function applyBridge(md) {
  if (!md.plan) return;
  if (!fresh(md)) return expire(md);
  const again=bridgePair(md.m,md.first,md.second).plan;
  if (!again || JSON.stringify([again.faces,again.groups])!==JSON.stringify([md.plan.faces,md.plan.groups]))
    return expire(md);
  mk.modal=null;
  commitPolygon(md.m,'bridge',md.plan);
  updateMaskBar();
}
