// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the dock under the 3D view: Verlauf (the scene and its steps), Referenzen, Notizen, Netz, KI. One tab at a time;
// "einklappen" leaves only the tab row and gives the 3D view the height. Tab and folding are remembered per browser.
// The counters show how many references and open notes there are (from the project state).
import { $, ui } from './core.js';

const KEY = 'chisel-bottomdock';
const tabs = [...document.querySelectorAll('#bottomDock [role="tab"]')];
const panels = [...document.querySelectorAll('#bottomDock .bdpanel')];
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* storage blocked */ }

function remember() {
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage blocked */ }
}

export function showTab(name, open = true) {
  if (!tabs.some((t) => t.dataset.bd === name)) name = 'hist';
  saved.tab = name;
  for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.bd === name));
  for (const p of panels) p.hidden = p.dataset.bd !== name;
  if (open) setFolded(false);
  remember();
}

export function setFolded(on) {
  saved.folded = !!on;
  document.body.classList.toggle('bd-folded', saved.folded);
  $('bdFold').textContent = saved.folded ? 'ausklappen' : 'einklappen';
  $('bdFold').setAttribute('aria-expanded', String(!saved.folded));
  remember();
}

for (const t of tabs) {
  t.addEventListener('click', () => {
    // a click on the open tab folds the dock, like a drawer
    if (t.getAttribute('aria-selected') === 'true' && !saved.folded) setFolded(true);
    else showTab(t.dataset.bd);
  });
}
$('bdFold').addEventListener('click', () => setFolded(!saved.folded));

function counts() {
  const refs = ui.state?.references?.length || 0;
  const open = (ui.state?.annotations || []).filter((n) => n.status === 'open').length;
  $('bdRefsN').textContent = refs ? String(refs) : '';
  $('bdNotesN').textContent = open ? String(open) : '';
}
for (const id of ['refs', 'notes']) new MutationObserver(counts).observe($(id), { childList: true, subtree: true });

showTab(saved.tab || 'hist', false);
setFolded(saved.folded ?? true);
counts();
