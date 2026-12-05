// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the "Gerade" box in the mask bar: on = the flat parts of the mask become protected planes (straight.js),
// shown first and kept only after "Übernehmen"; off = the planes are released and their points lie on the model
// again. Bevel faces (free) and roundings that drift from every plane stay as they are.
import * as THREE from 'three';
import { $ } from '../core.js';
import { maskGroup, mk } from '../scene.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { pushHistory, snapshot } from './edit.js';
import { saveMask } from './save.js';
import { maskById } from './state.js';
import { planStraight } from './straight.js';
import { surfSnap } from './surface.js';

const box = $('maskStraight');
const dialog = $('straightPreview');
let pending = null;

const params = () => ({ angle: Math.min(45, Math.max(0.5, Number($('straightAngle').value) || 3)),
  dev: Math.min(5, Math.max(0.01, Number($('straightDev').value) || 0.3)) });

function overlay(m, plan) {
  const tris = []; const segs = [];
  const at = (i) => plan.moves.get(i) || m.v[i];
  for (const g of plan.groups) for (const fi of g) {
    const f = m.faces[fi];
    for (let k = 1; k < f.length - 1; k++) tris.push(at(f[0]), at(f[k]), at(f[k + 1]));
  }
  for (const [i, p] of plan.moves) segs.push(m.v[i], p);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(tris),
    new THREE.MeshBasicMaterial({ color: 0x67ead8, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthTest: false, depthWrite: false })));
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segs),
    new THREE.LineBasicMaterial({ color: 0xff6b6b, depthTest: false })));
  group.traverse((o) => { o.renderOrder = 20; o.raycast = () => {}; });
  maskGroup.add(group);
  return group;
}
function close() {
  if (!pending) return;
  pending.group.removeFromParent();
  pending.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  pending = null;
  dialog.close();
  sync();
}

function turnOn(m) {
  const p = params();
  const plan = planStraight(m, p.angle, p.dev);
  if (plan.error) { maskStatus(plan.error, true); sync(); return; }
  const max = [...plan.moves].reduce((d, [i, q]) => Math.max(d, q.distanceTo(m.v[i])), 0);
  const faces = plan.groups.reduce((n, g) => n + g.length, 0);
  $('straightSummary').textContent = `${plan.groups.length} ${plan.groups.length === 1 ? 'Ebene' : 'Ebenen'} aus ${faces} von ${m.faces.length} Flächen (türkis) · bewegte Punkte: ${plan.moves.size} · größter Versatz: ${(max * 1000).toFixed(3)} mm (rote Linien). Der Rest bleibt organisch.`;
  pending = { m, plan, p, group: overlay(m, plan), sig: JSON.stringify([m.faces, m.v.length]) };
  dialog.showModal();
}
function apply() {
  if (!pending) return;
  const { m, plan, p, sig } = pending;
  if (maskById(mk.sel) !== m || JSON.stringify([m.faces, m.v.length]) !== sig) { close(); maskStatus('Maske geändert. „Gerade“ bitte noch einmal einschalten.', true); return; }
  const before = snapshot(m);
  for (const [i, q] of plan.moves) m.v[i].copy(q);
  m.form_rules = plan.rules; m.preciseFormEdit = true;
  m.straight = { angle: p.angle, dev: p.dev };
  pushHistory(m, before);
  close();
  mk.dirty.add(m.id);
  if (saveMask(m)) maskStatus(`Gerade: ${plan.groups.length} geschützte ${plan.groups.length === 1 ? 'Ebene' : 'Ebenen'}. Ausschalten macht sie wieder organisch.`);
  updateMaskBar();
}
function turnOff(m) {
  const before = snapshot(m);
  const rules = m.form_rules;
  if (rules) {
    const planeFaces = new Set(rules.planes.flat());
    const kept = new Set([...rules.free.flatMap((fi) => m.faces[fi]), ...rules.lines.flat()]);
    for (const fi of planeFaces) for (const i of m.faces[fi]) if (!kept.has(i)) m.v[i].copy(surfSnap(m.v[i]).p);
    m.form_rules = rules.free.length || rules.lines.length ? { ...rules, planes: [] } : null;
  }
  m.straight = null;
  pushHistory(m, before);
  mk.dirty.add(m.id);
  if (saveMask(m)) maskStatus('Gerade aus: die Ebenen sind wieder organisch und liegen auf dem Modell.');
  updateMaskBar();
}

box.addEventListener('change', () => {
  const m = maskById(mk.sel);
  if (!m) { sync(); return; }
  if (box.checked) turnOn(m); else turnOff(m);
});
$('straightApply').onclick = apply;
$('straightCancel').onclick = close;
dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
dialog.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } });

function sync() {  // the box shows the chosen mask's state
  if (pending) return;
  const m = maskById(mk.sel);
  box.checked = !!m?.straight;
  box.disabled = !m;
}
setInterval(sync, 300);
