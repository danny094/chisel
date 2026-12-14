// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- start screen: "Neues Projekt" asks where to begin (Edit, Retopo, Sculpt, KI · Bild & 3D) and makes the
// project with a free name ("Neues Projekt", "Neues Projekt 2", …).
import { $ } from '../core.js';
import { newProject } from './actions.js';

const dlg = $('startNewDialog');

$('startNew').addEventListener('click', () => dlg.showModal());
$('startNewCancel').addEventListener('click', () => dlg.close());
dlg.addEventListener('click', (e) => {
  const way = e.target.closest('[data-start]')?.dataset.start;
  if (e.target === dlg) dlg.close();  // a click on the darkened backdrop
  if (!way) return;
  dlg.close();
  newProject(way);
});
