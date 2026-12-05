// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { $ } from '../core.js';
import { maskGroup, mk } from '../scene.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { pushHistory, snapshot } from './edit.js';
import { planRules, rulePosition } from './formrules.js';
import { prune } from './rigid.js';
import { surfSnap } from './surface.js';
import { AXIS } from './axis.js';
import { selectionFor } from './selection.js';
import { saveMask } from './save.js';
import { maskById } from './state.js';
import { setSmooth } from './smoothbind.js';
import { roundsFor, smoothSnap } from './smoothsurface.js';
import { isMid, modelSnap } from './surface.js';

const tools = { ruleSurface: 'surface', ruleSmooth: 'smooth', ruleFree: 'free', rulePlane: 'protect',
  ruleLine: 'straight', rigidFlat: 'flatten', ruleRelease: 'release' };
const dialog = $('rulePreview');
let pending = null;

function draw(plan,m) {
  const segments = [];
  for (const group of plan.groups) {
    const rings = plan.edge ? [group] : group.map(i => m.faces[i]);
    for (const ring of rings) for (let j = 0; j < ring.length; j++) {
      if (plan.edge && j === ring.length-1) break;
      segments.push(plan.positions[ring[j]],plan.positions[ring[(j+1)%ring.length]]);
    }
  }
  for (const [i,p] of plan.moves) segments.push(m.v[i],p);
  const overlay = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segments),
    new THREE.LineBasicMaterial({ color: 0x67ead8, depthTest: false }));
  overlay.renderOrder = 20;
  maskGroup.add(overlay);
  return overlay;
}
function close() {
  if (!pending) return;
  const { overlay } = pending;
  if (overlay) { overlay.removeFromParent(); overlay.geometry.dispose(); overlay.material.dispose(); }
  pending = null;
  if (dialog.open) dialog.close();
}
function signature(m) { return JSON.stringify([m.v.map(p => p.toArray()),m.faces,m.mirror,m.mir,m.form_rules,m.rigid,m.planes]); }
// the bindings "Exakt" / "Glatt": every point of the chosen faces (and their mirror twins) onto the model or onto
// the smoothed model (smoothbind.js), except points with a stronger rule and points welded to another mask
const smoothMm = () => Math.min(100, Math.max(0.5, Number($('smoothMm').value) || 6));
function bindMoves(m, plan, border, smooth) {
  const rounds = smooth && roundsFor(smoothMm());
  const ids = new Set(plan.groups.flat().flatMap(fi => m.faces[fi]));
  if (m.mirror) for (const i of [...ids]) ids.add(m.mir[i]);
  const probe = { ...m, form_rules: plan.rules };
  for (const i of ids) {
    if (border.has(i) || rulePosition(probe,i,m.v[i]) || m.planes?.[m.rigid?.[i]]) continue;
    const q = smooth ? smoothSnap(m.v[i],rounds) : modelSnap(m.v[i]).p;  // also for a mask "Frei im Raum": once, on request
    if (m.mirror && isMid(m,i)) q.x = 0;
    if (q.distanceTo(m.v[i]) > 1e-7) plan.moves.set(i,q);
  }
  plan.positions = m.v.map((p,i) => plan.moves.get(i) || p);
  plan.points = ids;
}
async function begin(action,label) {
  const m = maskById(mk.sel);
  const selected = m && selectionFor(m);
  const edge = action === 'straight' || (action === 'release' && mk.selMode === 'e');
  if (!selected?.selected.size || selected.mode !== (edge ? 'e' : 'f')) {
    maskStatus(edge ? 'Erst die Kanten der Kette wählen.' : 'Erst die Flächen des Bereichs wählen.',true); return;
  }
  try {
    const neighbours = new Set(mk.list.filter(o => o !== m).flatMap(o =>
      o.v.flatMap((p,i) => o.cutVerts?.has(i) ? [] : [p.toArray().map(c => Math.round(c / 5e-5)).join(',')])));
    const border = new Set(m.v.flatMap((p,i) => !m.cutVerts?.has(i) && neighbours.has(p.toArray().map(c => Math.round(c / 5e-5)).join(',')) ? [i] : []));
    const op = edge && action === 'release' ? 'releaseLine' : action === 'smooth' ? 'surface' : action;
    const bind = action === 'surface' || action === 'smooth';
    if (action === 'smooth') { maskStatus('Glatte Form wird berechnet …'); await new Promise(r => setTimeout(r,30)); }
    const plan = planRules(m,selected.selected,op,AXIS[$('rigidAxis').value],border,false,null);
    if (bind || action === 'free') bindMoves(m,plan,border,action === 'smooth');
    if (action === 'free') plan.moves.clear();
    plan.smooth = bind || action === 'free' ? { on: action === 'smooth', mm: smoothMm(), action } : null;
    if (!plan.moves.size && !plan.conflict && plan.smooth) {  // nothing moves (e.g. "Frei"): no preview, at once
      pending = { m, plan, overlay: null, signature: signature(m) };
      apply(); return;
    }
    const overlay = draw(plan,m);
    pending = { m, plan, overlay, signature: signature(m) };
    const max = [...plan.moves].reduce((d,[i,p]) => Math.max(d,p.distanceTo(m.v[i])),0);
    $('ruleTitle').textContent = label;
    $('ruleSummary').textContent = (plan.edge ? 'Kanten' : 'Flächen') + ': ' +
      plan.groups.reduce((n,g) => n + g.length - (plan.edge ? 1 : 0),0) +
      (plan.groups.length > 1 ? ' (mit Spiegelgegenstück)' : '') +
      ' · Bewegte Punkte: ' + plan.moves.size + ' · Maximaler Versatz: ' + (max*1000).toFixed(3) + ' mm';
    $('ruleConflict').hidden = !plan.conflict;
    $('ruleAllow').checked = false;
    $('ruleApply').disabled = plan.conflict;
    dialog.showModal();
  } catch (e) { maskStatus(e.message,true); }
}
for (const [id,action] of Object.entries(tools)) $(id).addEventListener('click', () => begin(action,$(id).textContent));
$('ruleAllow').onchange = () => { $('ruleApply').disabled = pending?.plan.conflict && !$('ruleAllow').checked; };
$('ruleCancel').onclick = close;
dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
dialog.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } });
$('ruleApply').onclick = () => apply();
function apply() {
  if (!pending) return;
  const { m,plan,signature: initial } = pending;
  if (maskById(mk.sel) !== m || signature(m) !== initial) { close(); maskStatus('Maske geändert. Auswahl erneut prüfen.',true); return; }
  if (plan.conflict && !$('ruleAllow').checked) return;
  close();
  const before = snapshot(m);
  m.preciseFormEdit = true;
  if (plan.unbind.size) {
    for (const i of plan.unbind) m.rigid[i] = -1;
    prune(m);
  }
  for (const [i,p] of plan.moves) m.v[i].copy(p);
  m.form_rules = plan.rules.free.length || plan.rules.lines.length || plan.rules.planes.length ? plan.rules : null;
  if (plan.smooth) setSmooth(m,plan.points,plan.smooth.on,plan.smooth.mm);
  pushHistory(m,before);
  mk.dirty.add(m.id); if (!saveMask(m)) return; updateMaskBar();
  const n = plan.groups.reduce((k,g) => k + g.length,0);
  const text = { smooth: `Glatt: ${n} Flächen liegen auf der geglätteten Form (Unebenheiten bis ${plan.smooth?.mm} mm).`,
    surface: `Exakt: ${n} Flächen liegen genau auf dem Modell.`,
    free: `Frei: ${n} Flächen dürfen jetzt vom Modell abstehen. Sie bleiben beim Verschieben, wo du sie hinlegst.` };
  maskStatus(text[plan.smooth?.action] || 'Flächenauswahl übernommen.');
}
function info() {
  const m = maskById(mk.sel);
  const s = m && selectionFor(m);
  $('rigidInfo').textContent = s?.selected.size ? 'Ausgewählt: ' + s.selected.size : 'Keine ausdrückliche Auswahl.';
}
$('rigidSec').addEventListener('toggle',info);
setInterval(() => { if ($('rigidSec').open) info(); },500);
