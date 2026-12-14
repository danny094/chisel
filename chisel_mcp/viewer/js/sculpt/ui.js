// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Sculpt mode: the third entry of the mode menu in Full Mode (Object / Edit / Sculpt). Laid out as the V4 studio
// (studio.js): head bar, brush panel on the left (settings + brush tiles), parts drawer, status bar; the start
// card picks an object of the step or a new blob. "Fertig" writes the points back to Blender as one step.
import { $, api, hooks, isTyping, showError, ui } from '../core.js';
import { icon } from '../icons.js';
import { frame, loadVersion, mk } from '../scene.js';
import { setMaskMode, updateMaskBar } from '../masks/bar.js';
import { BRUSHES } from './brushes.js';
import { hideRing } from './input.js';
import { changed, loadMesh, loadStrandMeshes, markSaved, rehide, sculptable, sm, unload } from './mesh.js';
import { pushUndo, remember, sc, sculptStatus, undo } from './state.js';
import { closePartsMenu, paintMarks, renderParts } from './parts.js';
import { setBallMode } from './ball.js';
import { setThreads } from './threadtool.js';
import { loadThreads, th } from './threads.js';
import { setDrawer, studio, setNetMenu } from './studio.js';
import { clearProtection, invertProtection } from './brushmask.js';

const bar = $('sculptBar');
const tools = $('sculptTools');
let returnMode = 'object';

// the brush tiles: icon, name, a dot on the brush in use
for (const b of BRUSHES) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'scbrush';
  btn.dataset.brush = b.id;
  btn.title = `${b.name} (${b.key}): ${b.tip}`;
  const ico = icon(`sc_${b.id}`);
  const name = document.createElement('span');
  name.className = 'scname';
  name.textContent = b.name;
  const dot = document.createElement('span');
  dot.className = 'scdot';
  dot.setAttribute('aria-hidden', 'true');
  btn.append(ico, name, dot);
  btn.addEventListener('click', () => setTool(b.id));
  $('sculptBrushes').append(btn);
}
$('sculptBrushes').append($('sculptStrand'));

$('scMaskOpen').onclick=()=>{
  setNetMenu(false);
  sm.maskPanel=true;
  sm.paintMask=!sm.mask;
  render();
};
$('scMaskPaint').onclick=()=>{sm.paintMask=!sm.paintMask;render();};
$('scMaskClose').onclick=()=>{sm.maskPanel=sm.paintMask=false;render();};
$('scMaskClear').onclick=()=>{pushUndo(true);clearProtection(sm);render();};
$('scMaskInvert').onclick=()=>{pushUndo(true);invertProtection(sm);render();};
$('scMaskVis').onclick=()=>{
  if (sm.mask) sm.mask.tint.visible=!sm.mask.tint.visible;
  render();
};
function maskControls() {
  const enabled=sc.on && sm.mesh && !sc.busy && !sc.strandMode && !th.on && !sc.ballMode;
  if (!enabled) sm.paintMask=false;
  $('scMaskOpen').disabled=!enabled;
  $('scMaskPanel').hidden=!enabled || !sm.maskPanel;
  $('scMaskPaint').setAttribute('aria-pressed',String(!!sm.paintMask));
  $('scMaskClear').disabled=$('scMaskVis').disabled=!sm.mask;
  $('sculptNetBtn').classList.toggle('masked',!!sm.mask);
  const hidden=sm.mask && !sm.mask.tint.visible;
  $('scMaskVis').textContent=window.chiselT(hidden?'Schutz aktiv · anzeigen':'Markierung ausblenden');
}

function setTool(id) {
  if (sc.strandMode && !hooks.leaveStrand?.()) return;
  sm.paintMask=false;
  sc.tool = id;
  remember();
  render();
}

function render() {
  const started = !!sm.mesh;
  $('sculptPick').hidden = !sc.on || started;
  tools.hidden = !sc.on || !started;
  $('sculptFoot').hidden = !sc.on;
  studio(sc.on, started);
  maskControls();
  $('sculptTitle').textContent = started ? sm.obj : '';
  $('sculptDirty').hidden = !started || !sc.dirty;
  for (const btn of tools.querySelectorAll('button[data-brush]')) btn.setAttribute('aria-pressed', String(!sm.paintMask && !sc.strandMode && btn.dataset.brush === sc.tool));
  for (const btn of $('sculptDir').querySelectorAll('button')) btn.setAttribute('aria-pressed', String((btn.dataset.dir === 'sub') === sc.sub));
  $('sculptRadius').value = sc.radius;
  $('sculptRadiusVal').textContent = `${sc.radius} px`;
  $('sculptStrength').value = Math.round(sc.strength * 100);
  $('sculptStrengthVal').textContent = `${Math.round(sc.strength * 100)} %`;
  $('sculptMirror').checked = sc.mirror;
  $('sculptRes').value = sc.resolution;
  $('sculptResVal').textContent = String(sc.resolution);
  $('sculptDetails').checked = sc.details;
  $('sculptRemesh').disabled = !started || sc.busy;
  $('sculptUndo').disabled = !sc.undo.length || sc.busy;
  $('sculptUndo').hidden = !started;
  $('sculptDone').disabled = sc.busy;
  $('sculptDone').title = started ? 'Speichert die Form in Blender als einen Schritt' : 'Abbrechen';
  $('sculptStart').disabled = sc.busy || $('sculptObj').disabled;
  $('sculptBlob').disabled = sc.busy;
  $('sculptDone').textContent = started && sc.dirty ? 'Fertig' : started ? 'Beenden' : 'Abbrechen';
  $('sculptDiscard').hidden = !started || !sc.dirty;
  $('sculptEnter').hidden = true;  // the rail (rail.js) starts sculpting now
  $('sculptBall').disabled = !started || sc.busy;
  $('sculptThreads').disabled = !started || sc.busy || !!sc.strandMode;
  $('sculptBall').disabled ||= !!sc.strandMode;
  $('sculptRemesh').disabled ||= !!sc.strandMode;
  $('sculptPartsBtn').disabled = !!sc.strandMode;
  if (sc.strandMode && !$('sculptDrawer').hidden) setDrawer(false, false);
  $('sculptStrand').disabled = !started || sc.busy;
  renderParts();
  // the three everyday keys; the others sit at their controls (X at X-Symmetrie, R in Netz, K / T in Teile,
  // Strg+Rad and [ ] at Größe, Strg+Z at Rückgängig, Tab at the mode)
  $('sculptHint').replaceChildren(...(started ? [['LMT', 'Modellieren'], ['Shift', 'Glätten'], ['Alt', 'Richtung umkehren']] : [])
    .map(([k, t]) => { const s = document.createElement('span'); const kb = document.createElement('kbd'); kb.textContent = k; s.append(kb, t); return s; }));
}
sc.onChange = render;

function fillObjects() {
  const sel = $('sculptObj');
  const names = sculptable();
  sel.replaceChildren(...names.map((n) => new Option(n, n)));
  sel.disabled = !names.length;
  $('sculptStart').disabled = sc.busy || !names.length;
  sel.closest('.scstart-row').hidden = !names.length;
  const pick = $('sculptPick');
  pick.querySelector('h3').textContent = names.length ? 'Mesh zum Formen' : 'Noch kein Mesh zum Sculpten';
  pick.querySelector('p').textContent = names.length ? 'Wähle ein vorhandenes Mesh oder starte mit einer Form.'
    : mk.list.length ? 'Freie Netze bleiben in Edit, Masken in Retopo. Sculpt braucht ein eigenes Mesh. Mit Esc zurück.'
    : 'Starte mit einem Blob oder gehe mit Esc zurück.';
}

export function enterSculpt() {
  if (ui.mode !== 'full') { showError('Sculpten geht im Full Mode.'); return; }
  returnMode = document.body.dataset.meshMode || 'object';
  setMaskMode('object');
  sc.on = true;
  mk.sculpting = true;
  sc.undo = [];
  sc.lost = false;
  sc.dirty = false;
  bar.hidden = false;
  $('sculptModeSel').value = 'sculpt';
  fillObjects();
  refreshParts();
  loadThreads();
  updateMaskBar();
  render();
  sculptStatus('');
}

/** the part lists without strand meshes, once Blender has said which meshes are strands */
async function refreshParts() {
  await loadStrandMeshes();
  if (sc.on) { fillObjects(); renderParts(); }
}

/** leave Sculpt mode; unsaved strokes are written to Blender first unless discard */
export async function exitSculpt({ discard = false } = {}) {
  if (!sc.on) return true;
  if (sc.strandMode && !hooks.leaveStrand?.()) return false;
  if (sm.mesh && sc.dirty && !discard && !(await save())) return false;
  setBallMode(false);
  if (th.on) setThreads(false);  // saves a pose
  closePartsMenu();
  sc.marked.clear();
  unload();
  sc.on = false;
  mk.sculpting = false;
  paintMarks();
  sc.undo = [];
  bar.hidden = true;
  tools.hidden = true;
  $('sculptFoot').hidden = true;
  hideRing();
  updateMaskBar();
  render();
  return true;
}

async function save() {
  sc.busy = true;
  render();
  sculptStatus('Speichere in Blender …');
  try {
    const res = await api('/api/sculpt/apply', { method: 'POST',
      body: JSON.stringify({ object: sm.obj, changed: changed() }) });
    markSaved();
    sc.dirty = false;
    if (res.strandBinding) sm.strandBinding = res.strandBinding;
    if (res.strandWarning) showError(res.strandWarning);
    else sculptStatus('');
    loadVersion(res.version);
    return true;
  } catch (err) {
    sculptStatus(err.message, true);
    return false;
  } finally {
    sc.busy = false;
    render();
  }
}

/** sculpt this part from now on (its points from Blender); the undo list starts again */
sm.reload = async (name) => {
  await loadMesh(name);
  sc.undo = [];
  sc.lost = false;
  sc.dirty = false;
};

async function start(name) {
  sc.busy = true;
  render();
  sculptStatus('Lade das Netz …');
  try {
    await sm.reload(name);
    sculptStatus(sm.warnings.join(' · '));
  } catch (err) {
    sculptStatus(err.message, true);
  } finally {
    sc.busy = false;
    render();
  }
}

async function newBlob() {
  sc.busy = true;
  render();
  sculptStatus('Lege einen Blob an …');
  try {
    const res = await api('/api/sculpt/blob', { method: 'POST', body: JSON.stringify({ detail: Number($('sculptDetail').value) }) });
    (hooks.modelLoaded ||= []).push(function once() {
      hooks.modelLoaded.splice(hooks.modelLoaded.indexOf(once), 1);
      frame(true);
    });
    loadVersion(res.version);
    sc.busy = false;
    await start(res.object);
  } catch (err) {
    sc.busy = false;
    sculptStatus(err.message, true);
    render();
  }
}

// ---- controls
$('sculptStart').addEventListener('click', () => start($('sculptObj').value));
$('sculptBlob').addEventListener('click', newBlob);
async function finishOrBack() {
  if (!sc.on || sc.busy) return;
  const mode = sm.mesh ? 'object' : returnMode;
  if (await exitSculpt()) setMaskMode(mode);
}
$('sculptDone').addEventListener('click', finishOrBack);
$('sculptDiscard').addEventListener('click', () => {
  if (confirm('Alle Striche seit dem Start verwerfen?')) exitSculpt({ discard: true });
});
$('sculptUndo').addEventListener('click', () => undo());
$('sculptRadius').addEventListener('input', (e) => sc.setRadius(Number(e.target.value)));
$('sculptStrength').addEventListener('input', (e) => { sc.strength = Number(e.target.value) / 100; remember(); render(); });
$('sculptMirror').addEventListener('change', (e) => { sc.mirror = e.target.checked; remember(); render(); });
for (const btn of $('sculptDir').querySelectorAll('button')) {
  btn.addEventListener('click', () => { sc.sub = btn.dataset.dir === 'sub'; render(); });
}
async function leaveFor(mode) {
  if (mode === 'sculpt') return;
  if (await exitSculpt()) setMaskMode(mode);
  else $('sculptModeSel').value = 'sculpt';
  updateMaskBar();
}
for (const b of document.querySelectorAll('[data-sculpt-way]'))
  b.addEventListener('click', () => leaveFor(b.dataset.sculptWay));
$('sculptModeSel').addEventListener('change', (e) => {
  e.target.blur();
  leaveFor(e.target.value);
});

// the mode menus of the mask bars offer "Sculptmodus" too (masks/bar.js calls this)
hooks.enterSculpt = enterSculpt;
// leaving Full Mode saves what was sculpted
(hooks.mode ||= []).push((mode) => { if (mode !== 'full' && sc.on) exitSculpt(); else render(); });
$('sculptEnter').addEventListener('click', enterSculpt);
// a new step was loaded while sculpting (e.g. the blob): hide the object of model.glb again
(hooks.modelLoaded ||= []).push(() => { if (sc.on) { rehide(); fillObjects(); renderParts(); refreshParts(); } });

window.addEventListener('keydown', (e) => {
  if (!sc.on || isTyping(e.target) || sc.strandMode) return;
  const key = e.key.toLowerCase();
  let done = true;
  if ((e.ctrlKey || e.metaKey) && key === 'z') undo();
  else if (e.ctrlKey || e.metaKey || e.altKey) done = false;
  else if (key === 'escape' && !sm.mesh) finishOrBack();
  else if (key === 'tab') { exitSculpt().then((ok) => { if (ok) setMaskMode('object'); }); }
  else if (key === '[') sc.setRadius(sc.radius * 0.85);
  else if (key === ']') sc.setRadius(sc.radius * 1.15);
  else if (key === 'x' && !th.on) { sc.mirror = !sc.mirror; remember(); render(); }
  else {
    const b = BRUSHES.find((x) => x.key.toLowerCase() === key);
    if (b && sm.mesh && !th.on) setTool(b.id);  // in threads mode G / S belong to the threads
    else done = false;
  }
  if (done) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

render();
