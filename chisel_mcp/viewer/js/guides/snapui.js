// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the snap switches (snap.js): angles on / off with the step in degrees, points on / off. The same small group
// sits in the head bar while drawing and in the properties card; every copy follows a change made in another.
import { $ } from '../core.js';
import { clampStep, setSnap } from './snap.js';
import { gl } from './state.js';

const copies = new Set();

function refresh() {
  for (const c of [...copies]) {
    if (c.box.isConnected) c.seen = true;
    else if (c.seen) { copies.delete(c); continue; }  // a properties card that was replaced (a new one is not placed yet)
    c.ang.checked = !!gl.opts.snap;
    c.pts.checked = !!gl.opts.snapPts;
    if (document.activeElement !== c.step) c.step.value = String(gl.opts.snapStep);
    c.step.disabled = !gl.opts.snap;
  }
}

function check(text, title) {
  const l = document.createElement('label');
  l.className = 'check';
  l.title = title;
  const i = document.createElement('input');
  i.type = 'checkbox';
  l.append(i, ' ' + text);
  return [l, i];
}

export function snapControls(box = document.createElement('span')) {
  box.classList.add('gsnap');
  const [angL, ang] = check('Winkel', 'Ein Stück rastet bei Vielfachen dieses Winkels ein (Neigung und Richtung, Blender-Achsen)');
  const step = document.createElement('input');
  step.type = 'number';
  step.min = '1';
  step.max = '90';
  step.step = '1';
  step.className = 'gstep';
  step.setAttribute('aria-label', 'Winkel zum Einrasten in Grad');
  step.title = 'Winkel zum Einrasten in Grad (1 bis 90)';
  const deg = document.createElement('span');
  deg.className = 'gdeg';
  deg.textContent = '°';
  const [ptsL, pts] = check('Punkte', 'Ein Punkt rastet auf andere Punkte von Hilfslinien ein, zum Verbinden');
  const label = document.createElement('span');
  label.className = 'mtip';
  label.textContent = 'Einrasten:';
  box.replaceChildren(label, angL, step, deg, ptsL);
  ang.addEventListener('change', () => { setSnap({ angles: ang.checked }); refresh(); });
  pts.addEventListener('change', () => { setSnap({ points: pts.checked }); refresh(); });
  step.addEventListener('change', () => { setSnap({ step: clampStep(step.value) }); step.value = String(gl.opts.snapStep); refresh(); });
  step.addEventListener('keydown', (e) => { if (e.key === 'Enter') step.blur(); });
  copies.add({ box, ang, pts, step });
  refresh();
  return box;
}

snapControls($('guideSnapBox'));  // the head bar copy
