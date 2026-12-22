// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the start screen: Chisel opens on it (once per browser tab), the CHISEL mark and "Projekte" in the top bar
// bring it back. Left the new project, "Vorhandenes öffnen …" and the time ranges, right the projects and the
// linked Blender folders. Esc goes back to the open project; while it is shown, keys stay away from the 3D view.
import { $, hooks, params, showError } from '../core.js';
import { load, st } from './data.js';
import { renderFolder } from './folderview.js';
import { renderOverview } from './overview.js';
import { closeMenu, menuOpen } from './popmenu.js';
import { clearSwitchError, restoreSwitchError } from './switcherror.js';
import './openmenu.js';
import './newproject.js';

const screen = $('startScreen');
const main = $('startMain');
const SEEN = 'chisel-start';

function render() {
  st.seq++;
  for (const b of screen.querySelectorAll('[data-filter]')) {
    b.setAttribute('aria-pressed', String(!st.folder && b.dataset.filter === st.filter));
  }
  main.replaceChildren();
  if (st.folder) renderFolder(main); else renderOverview(main);
  restoreSwitchError();
  main.scrollTop = 0;
}

export async function showStart() {
  st.folder = null;  // back to the overview
  screen.hidden = false;
  document.body.classList.add('start-on');
  try { await load(); } catch (err) { showError(err.message); }
  render();
}

function close() {
  clearSwitchError();
  closeMenu();
  screen.hidden = true;
  document.body.classList.remove('start-on');
  try { sessionStorage.setItem(SEEN, 'yes'); } catch { /* storage blocked */ }
}

st.render = render;
st.close = close;

screen.querySelector('.start-nav').addEventListener('click', (e) => {
  const filter = e.target.closest('[data-filter]')?.dataset.filter;
  if (!filter) return;
  st.filter = filter;
  st.folder = null;
  render();
});
for (const brand of document.querySelectorAll('.brand')) {
  brand.classList.add('brand-home');
  brand.title = 'Projektübersicht';
  brand.addEventListener('click', showStart);
}
$('startOpen').addEventListener('click', showStart);

window.addEventListener('keydown', (e) => {
  if (screen.hidden || e.target.closest?.('dialog')) return;  // dialogs over the screen keep their keys
  e.stopPropagation();
  if (e.key !== 'Escape') return;
  if (menuOpen()) closeMenu(); else close();
}, true);

// a new step or another project while it is shown: draw it anew
(hooks.projects ||= []).push(() => {
  if (!screen.hidden) load().then(render).catch(() => {});
});

let seen = false;
try { seen = sessionStorage.getItem(SEEN) === 'yes'; } catch { /* storage blocked */ }
if (!seen && !params.has('check')) showStart();  // not over the viewer's own checks (?check=parity)
