// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the guide tool: its button (above the mask tools, works without a mask), the head bar with the options,
// the key line below and the keyboard (L switches the tool on and off while no mask is being edited).
// The options show and change the selected line; without one they are the settings for the next line.
import { $, hooks, ui } from '../core.js';
import { cancelCreate, selectMask, updateMaskBar } from '../masks/bar.js';
import { maskActive } from '../masks/input.js';
import { fmtDeg, pieceAngles } from './angles.js';
import { drawGuides, drawPreview } from './draw.js';
import { editActive } from './pick.js';
import { snapLabel } from './snap.js';
import { createGuide, deleteGuide, emit, gl, guideById, onGuides, patchGuide, removePoint, undoGuideMove } from './state.js';

// a key in a text field belongs to the field; checkboxes and buttons (Spiegeln X, the + in the layers) do not hold it
export const typing = (t) => !!t.closest?.('textarea, select, [contenteditable="true"]')
  || (t.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range', 'color', 'submit'].includes(t.type));

let statusTimer = 0;
export function guideStatus(text, error = false) {
  const el = $('guideStatus');
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('err', error);
  clearTimeout(statusTimer);
  if (text && !error) statusTimer = setTimeout(() => { el.hidden = true; }, 6000);
}

// the angle of the piece being drawn, live in the key line
export function showAngle() {
  const el = $('guideAngle');
  const last = gl.draft?.pts.at(-1);
  const lock = gl.axis ? `Achse ${gl.axis.toUpperCase()}` : '';
  if (!gl.on || !last || !gl.hover) { el.textContent = lock; return; }
  const a = pieceAngles(last.p, gl.hover);
  const snap = gl.snap ? ` · eingerastet ${snapLabel()}` : '';
  el.textContent = `${lock ? lock + ' · ' : ''}Neigung ${fmtDeg(a.tilt)} · Richtung ${fmtDeg(a.dir)} · ${a.len.toFixed(3)} m${snap}`;
}

export function setGuideTool(on) {
  if (on && ui.mode !== 'full') return;
  if (on) { cancelCreate(); selectMask(null); }
  if (!on && gl.draft) finishDraft(false);  // "Fertig" or L keeps what was drawn; only Esc throws it away
  if (!on) { gl.hover = null; gl.axis = null; gl.selPt = null; gl.snap = null; }
  gl.on = on;
  $('guideTool').setAttribute('aria-pressed', String(on));
  guideStatus('');
  drawGuides();
  updateGuideBar();
  updateMaskBar();
}

// a line ends whenever the person wants: after one piece or a thousand. With only the first point set, the point
// under the cursor becomes the second one.
export function finishDraft(closed) {
  const d = gl.draft;
  if (d && d.pts.length === 1 && gl.hover) d.pts.push({ p: gl.hover.clone(), smooth: false });
  gl.draft = null;
  gl.hover = null;
  gl.axis = null;
  gl.snap = null;
  drawPreview();
  showAngle();
  if (d && d.pts.length >= 2) createGuide(d.pts, closed && d.pts.length >= 3, d.anchor);
  else if (d) guideStatus('Eine Linie braucht mindestens zwei Punkte.', true);
  updateGuideBar();
}

function keysFor() {
  if (gl.draft) {
    return [['Klick', 'Punkt'], ['Ziehen', 'Kurve'], ['Umschalt', `Raster ${gl.step}°`], ['X Y Z', 'Achse'], ['Klick auf Start', 'schließen'],
      ['Rücktaste', 'letzten zurück'], ['Enter', 'fertig'], ['Esc', 'abbrechen']];
  }
  return [['Klick', 'neue Linie'], ['Klick auf Punkt', 'wählen'], ['G', 'verschieben, dann X Y Z'],
    ['Strg+Klick auf Punkt', 'Endpunkt verbinden'], ['Strg+Z', 'Verschiebung zurücknehmen'], ['Entf', gl.selPt ? 'Punkt löschen' : 'Linie löschen'], ['L / Esc', 'Werkzeug aus']];
}

export function updateGuideBar() {
  const on = ui.mode === 'full' && gl.on;
  $('guideTool').hidden = ui.mode !== 'full';
  $('guideBar').hidden = !on;
  $('guideFoot').hidden = !on;
  document.body.classList.toggle('guiding', on);
  if (!on) return;
  const g = !gl.draft && guideById(gl.sel);
  const o = g || gl.opts;
  $('guideTitle').textContent = gl.draft ? 'Neue Hilfslinie' : g ? g.name : 'Hilfslinie';
  for (const b of $('guideMode').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.mode === o.mode));
  $('guideMirror').checked = !!o.mirror;
  $('guideCount').textContent = `${gl.list.length} ${gl.list.length === 1 ? 'Linie' : 'Linien'} · global`;
  $('guideHint').replaceChildren(...keysFor().map(([k, t]) => {
    const s = document.createElement('span');
    const b = document.createElement('kbd');
    b.textContent = k;
    s.append(b, t);
    return s;
  }));
}

function setOption(changes) {
  const g = !gl.draft && guideById(gl.sel);
  if (g) { patchGuide(g, changes); return; }
  Object.assign(gl.opts, changes);
  drawPreview();
  updateGuideBar();
}

$('guideTool').addEventListener('click', () => setGuideTool(!gl.on));
$('guideDone').addEventListener('click', () => setGuideTool(false));
for (const b of $('guideMode').querySelectorAll('button')) b.addEventListener('click', () => setOption({ mode: b.dataset.mode }));
$('guideMirror').addEventListener('change', (e) => setOption({ mirror: e.target.checked }));

window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || typing(e.target)) return;  // already taken (a running G in grab.js) or typing in a field
  if (ui.mode !== 'full' || maskActive()) return;
  const k = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  if (k === 'l' && !ctrl && !e.altKey) { e.preventDefault(); setGuideTool(!gl.on); return; }
  if (!editActive()) return;
  if (e.target.closest?.('.side') && ['Delete', 'Enter', 'Escape'].includes(e.key) && !gl.draft) return;  // the layer list has its own keys
  if (e.key === 'Enter' && gl.draft) { e.preventDefault(); finishDraft(false); return; }
  if (gl.draft && !ctrl && !e.altKey && ['x', 'y', 'z'].includes(k)) {  // lock the next piece onto a world axis
    e.preventDefault();
    gl.axis = gl.axis === k ? null : k;
    showAngle();
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    if (gl.axis) { gl.axis = null; showAngle(); } else if (gl.draft) { gl.draft = null; gl.hover = null; drawPreview(); showAngle(); updateGuideBar(); }
    else if (gl.selPt) { gl.selPt = null; emit(); } else if (gl.on) setGuideTool(false); else if (gl.sel) { gl.sel = null; emit(); }
    return;
  }
  if ((e.key === 'Backspace' || (ctrl && k === 'z')) && gl.draft) {
    e.preventDefault();
    gl.draft.pts.pop();
    if (!gl.draft.pts.length) gl.draft = null;
    drawPreview();
    updateGuideBar();
    return;
  }
  if (ctrl && k === 'z' && !e.shiftKey && !gl.draft && (gl.sel || gl.on)) {
    e.preventDefault();
    undoGuideMove();
    return;
  }
  if ((e.key === 'Delete' || k === 'x') && !gl.draft && gl.sel) {
    e.preventDefault();
    const g = guideById(gl.sel);
    if (g && gl.selPt?.gid === g.id) {
      if (!removePoint(g, gl.selPt.i)) guideStatus('Weniger Punkte geht nicht. Entf ohne gewählten Punkt löscht die ganze Linie.', true);
    } else if (g && window.confirm(`Hilfslinie „${g.name}“ löschen?`)) deleteGuide(g.id);
  }
});

// a mask chosen for editing takes the mouse over: the guide tool steps aside
new MutationObserver(() => { if (!$('maskBar').hidden && gl.on) setGuideTool(false); })
  .observe($('maskBar'), { attributes: true, attributeFilter: ['hidden'] });
onGuides(updateGuideBar);
(hooks.mode ||= []).push((mode) => { if (mode !== 'full') setGuideTool(false); else updateGuideBar(); });
