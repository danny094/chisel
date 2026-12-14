// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, showError, ui } from './core.js';
import { restore } from './masks/edit.js';
import { awaitMaskSaves } from './masks/save.js';
import { setMode } from './mode.js';
import { renderInfo, renderNotes, resetView } from './projects.js';
import { action, applyShading, controls, frame, loadVersion, mixer, playing, selectClip, setPlaying, setSpeed, speed } from './scene.js';
import { refresh } from './state.js';

// ------------------------------------------------------------ controls
// Agent / Ansehen / Bearbeiten (also the start screen's new project); the tab remembers the choice
export async function switchMode(mode) {
  if (mode === 'full' && !ui.state?.locked) await api('/api/lock', { method: 'POST', body: JSON.stringify({ locked: true }) });
  if (mode !== 'full' && ui.state?.locked) {
    await awaitMaskSaves();
    await api('/api/lock', { method: 'POST', body: JSON.stringify({ locked: false }) });
  }
  setMode(mode);
  try { sessionStorage.setItem('chisel-mode', mode); } catch { /* storage blocked */ }
  await refresh();
}
$('modes').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  try { await switchMode(b.dataset.mode); } catch (err) { showError(err.message); }
});
$('fullDone').addEventListener('click', async () => {
  try {
    await awaitMaskSaves();
    await api('/api/lock', { method: 'POST', body: JSON.stringify({ locked: false }) });
    try { sessionStorage.setItem('chisel-mode', 'watch'); } catch { /* storage blocked */ }
    setMode('watch');
    await refresh();
  } catch (err) { showError(err.message); }
});
$('shading').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  ui.shade = b.dataset.shade;
  $('shading').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  applyShading();
});
$('speed').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  setSpeed(Number(b.dataset.speed));
  $('speed').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
});
$('play').addEventListener('click', () => setPlaying(!playing));
$('clip').addEventListener('change', (e) => selectClip(Number(e.target.value)));
$('scrub').addEventListener('input', (e) => {
  if (!action) return;
  setPlaying(false);
  action.time = Number(e.target.value) / 1000 * action.getClip().duration;
  mixer.update(0);
});
$('turntable').addEventListener('change', (e) => { controls.autoRotate = e.target.checked; });
$('resetView').addEventListener('click', () => frame(true));
$('showResolved').addEventListener('change', (e) => { ui.showResolved = e.target.checked; renderNotes(); });
$('analyze').addEventListener('click', async () => {
  const btn = $('analyze');
  btn.disabled = true;
  btn.textContent = 'Läuft …';
  try {
    const result = await api('/api/analyze');
    ui.analysis = { ...result, forVersion: ui.state?.active };
    if (ui.viewing !== ui.state?.active) loadVersion(ui.state.active);
    renderInfo();
  } catch (err) { showError(err.message); }
  btn.disabled = false;
  btn.textContent = 'Analysieren';
});
$('restore').addEventListener('click', async () => {
  try {
    await api(`/api/versions/${ui.viewing}/restore`, { method: 'POST', body: '{}' });
    await refresh();
  } catch (err) { showError(err.message); }
});
