// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Sculpt V4 studio (Figma "Chisel · Sculpt V4"): while sculpting the window belongs to sculpting. Own head bar
// (name, "Remesh ▾", the mode, Rückgängig / Verwerfen / Fertig), the brush panel on the left, the view
// in the middle, "Teile ▾" opens a drawer over the right edge of the view (the view does not move), a status bar
// at the bottom. The app's top bar, rail, side column and dock rest meanwhile; other modes are untouched.
// Behaviour stays in ui.js / parts.js / remesh.js / ball.js / threadtool.js; this module only lays it out.
import { displayPanel, closeDisplay } from './appearance.js';
import { $ } from '../core.js';

const KEY = 'chisel-sculpt-studio';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* storage blocked */ }
const remember = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage blocked */ } };

const net = $('sculptNetMenu');
const netBtn = $('sculptNetBtn');
const drawer = $('sculptDrawer');
const partsBtn = $('sculptPartsBtn');

export function setNetMenu(open) {
  net.hidden = !open;
  netBtn.setAttribute('aria-expanded', String(open));
  netBtn.classList.toggle('on', open);
}

export function setDrawer(open, keep = true) {
  drawer.hidden = !open;
  partsBtn.setAttribute('aria-expanded', String(open));
  partsBtn.classList.toggle('on', open);
  if (keep) { saved.drawer = open; remember(); }
}

netBtn.addEventListener('click', () => setNetMenu(net.hidden));
partsBtn.addEventListener('click', () => {
  setDrawer(drawer.hidden);
  if(!drawer.hidden) drawer.querySelector('[data-part]')?.focus({preventScroll:true});
});
document.addEventListener('pointerdown', (e) => {
  if (!net.hidden && !$('sculptNet').contains(e.target)) setNetMenu(false);
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !net.hidden) setNetMenu(false); });
// "Neu vernetzen" runs the remesh (remesh.js listens on the button); the menu closes with it
$('sculptRemesh').addEventListener('click', () => setNetMenu(false));

// the shading buttons (MatCap, Wireframe, Material, Licht) sit under "Anzeige" while sculpting
const shading = $('shading');
const shadingHome = { parent: shading.parentElement, next: shading.nextSibling };

export function studio(on, started) {
  document.body.classList.toggle('sculpt-studio', on);
  $('sculptTopRight').hidden = !on;
  partsBtn.hidden = !started;
  $('sculptNet').hidden = !on;
  netBtn.disabled = !started;
  if (on && shading.parentElement !== displayPanel) displayPanel.append(shading);
  if (!on || !started) closeDisplay();
  $('scDisplayBtn').hidden = !on || !started;
  if (!on && shading.parentElement !== shadingHome.parent) shadingHome.parent.insertBefore(shading, shadingHome.next);
  if (!on || !started) { setNetMenu(false); setDrawer(false, false); }
  else if (drawer.hidden && saved.drawer && !studio.shown) setDrawer(true, false);
  studio.shown = on && started;
}
