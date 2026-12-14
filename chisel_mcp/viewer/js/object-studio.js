// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, hooks, ui } from './core.js';
import { emit, gl, onGuides } from './guides/state.js';
import { chooseWay } from './rail.js';
import { mk } from './scene.js';

const shelf = $('objectShelf');
const drawer = $('objectParts');
const display = $('objectDisplay');
const partsToggle = $('objectPartsToggle');
const displayToggle = $('objectDisplayToggle');
const workStatus = $('objectWorkStatus');
const oldControls = new Map();
const menus = new Map([[partsToggle, drawer], [displayToggle, display]]);
let active = false;

function dock(node, target) {
  const home = document.createComment(node.id || node.className);
  node.before(home);
  oldControls.set(node, home);
  target.append(node);
}

function showPanel(panel) {
  for (const [button, section] of menus) {
    section.hidden = section !== panel;
    button.setAttribute('aria-expanded', String(!section.hidden));
  }
}

for (const [button, panel] of menus) {
  button.addEventListener('click', () => showPanel(panel.hidden ? panel : null));
}
document.addEventListener('pointerdown', (event) => {
  if (!active || display.hidden || display.contains(event.target) || displayToggle.contains(event.target)) return;
  showPanel(null);
}, true);
$('objectToRetopo').addEventListener('click', () => chooseWay('retopo'));
$('objectToEdit').addEventListener('click', () => chooseWay('edit'));
$('objectToSculpt').addEventListener('click', () => chooseWay('sculpt'));
$('objectImage').addEventListener('click', () => document.querySelector('[data-ws="image"]').click());
$('modes').addEventListener('click', () => { workStatus.open = false; });

function update(editing) {
  const shown = ui.mode === 'full' && !editing && !mk.sculpting;
  if (shown === active) return;
  active = shown;
  document.body.classList.toggle('object-studio', active);
  for (const id of ['objectModeNav', 'objectViewButtons', 'objectShelf', 'objectWorkStatus', 'objectSelection']) $(id).hidden = !active;
  if (!active) {
    showPanel(null);
    workStatus.open = false;
    for (const [node, home] of oldControls) home.replaceWith(node);
    oldControls.clear();
    return;
  }
  dock($('modes'), workStatus);
  dock($('fullNote'), workStatus);
  dock($('fullShowActive'), workStatus);
  dock($('maskObjTools'), shelf);
  dock($('maskObjBar'), $('objectSelection'));
  dock($('sceneCard'), drawer);
  dock($('layersCard'), drawer);
  dock($('maskObjCard'), drawer);
  dock($('mainRow'), display);
  dock($('mainOpacity').closest('label'), display);
  dock($('mainLook'), display);
  dock($('shading'), display);
  drawer.append($('objectGuides'));
  if (gl.sel || gl.selPt) { gl.sel = gl.selPt = null; emit(); }
}

hooks.objectStudio = update;
onGuides(() => {
  const toggle = $('guidesList').querySelector('.ghead .eye');
  $('objectGuideEye').disabled = !toggle || !toggle.dataset.available;
  $('objectGuideEye').setAttribute('aria-pressed', toggle?.getAttribute('aria-pressed') || 'false');
  if (toggle) $('objectGuideEye').innerHTML = toggle.innerHTML;
});
$('objectGuideEye').addEventListener('click', () => $('guidesList').querySelector('.ghead .eye')?.click());
