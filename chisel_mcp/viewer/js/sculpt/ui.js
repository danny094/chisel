// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Sculpt mode: the third entry of the mode menu in Full Mode (Object / Edit / Sculpt). Laid out as the V4 studio
// (studio.js): head bar, brush panel on the left (settings + brush tiles), parts drawer, status bar; the start
// card picks an object of the step or a new blob. "Fertig" writes the points back to Blender as one step.
import './groom/main.js';
import { $, api, hooks, isTyping, showError, ui } from '../core.js';
import { icon } from '../icons.js';
import { frame, loadVersion, mk } from '../scene.js';
import './catalog.js';
import { binding, borrow, decide, reason, resumeEdit, validateReturn } from './handoff.js';
import { loadMasks } from '../masks/state.js';
import { changingGeometry } from '../masks/workmode.js';
import { maskStatus, setMaskMode, updateMaskBar } from '../masks/bar.js';
import { bindAppearance, syncOpacity } from './appearance.js';
import { paintProfile } from './brush-panel.js';
import { BRUSHES } from './brushes.js';
import { fixedBase } from './fixed-crease.js';
import { drawSurface } from './mesh.js';
import { hideRing } from './input.js';
import { changed, loadMesh, loadStrandMeshes, markSaved, rehide, sculptable, sm, unload } from './mesh.js';
import { pushUndo, remember, sc, sculptStatus, undo } from './state.js';
import { closePartsMenu, paintMarks, renderParts } from './parts.js';
import { setBallMode } from './ball.js';
import { setThreads } from './threadtool.js';
import { loadThreads, th } from './threads.js';
import { setDrawer, studio, setNetMenu } from './studio.js';
import { deselectMask, maskControls } from './mask-ui.js';

const bar = $('sculptBar');
const tools = $('sculptTools');
let returnMode = 'object';
bindAppearance(sm, paintMarks, hideRing, maskControls);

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

function setTool(id) {
  if (sm.draft || hooks.sculptStrokeActive?.()) return;
  if (sc.strandMode && !hooks.leaveStrand?.()) return;
  sm.paintMask=false;
  if (sc.tool !== id) { hooks.cancelFixedStroke?.(); sm.fixed = null; }
  sc.tool = id;
  remember();
  render();
}

$('creaseLimit').onchange = (e) => {
  hooks.cancelFixedStroke?.();
  sm.fixed = e.target.checked && sc.tool === 'crease' && sm.mesh ? fixedBase(sm, drawSurface) : null;
  render();
};

function renderDirection() {
  const which = sc.tool === 'crease' ? ['Rille', 'Grat'] : null;
  for (const btn of $('sculptDir').querySelectorAll('button')) {
    const sub = btn.dataset.dir === 'sub';
    const label = window.chiselT(which ? which[+sub] : sub ? 'Abtragen' : 'Aufbauen');
    const title = which || !sub ? label : window.chiselT('Abtragen (oder Alt halten)');
    if (btn.lastChild.nodeValue !== label) btn.lastChild.nodeValue = label;
    if (btn.title !== title) btn.title = title;
    btn.setAttribute('aria-pressed', String(sub === sc.sub));
  }
  $('creaseLimitRow').hidden = sc.tool !== 'crease' || sm.paintMask || sc.strandMode || sc.ballMode || th.on;
  $('creaseLimit').checked = !!sm.fixed;
}

import { syncScope } from './region-preview.js';

function render() {
  const started = !!sm.mesh;
  $('sculptPick').hidden = !sc.on || started;
  tools.hidden = !sc.on || !started;
  $('sculptFoot').hidden = !sc.on;
  studio(sc.on, started);
  syncOpacity(sm);
  $('sculptTitle').textContent = sm.freePlane ? (window.chiselLang==='en'?'Free · XZ':'Frei · XZ') : started ? sm.obj : '';
  $('sculptDirty').hidden = !started || !sc.dirty;
  for (const btn of tools.querySelectorAll('button[data-brush]')) btn.setAttribute('aria-pressed', String(!sm.paintMask && !sc.strandMode && btn.dataset.brush === sc.tool));
  renderDirection();
  paintProfile(started && sc.on && !th.on);
  $('sculptRadius').value = sc.radius;
  $('sculptRadiusVal').textContent = `${sc.radius} px`;
  $('sculptStrength').value = Math.round((sm.draft?.weight ?? sc.strength) * 100);
  $('sculptStrengthVal').textContent = `${Math.round((sm.draft?.weight ?? sc.strength) * 100)} %`;
  $('sculptMirror').checked = sc.mirror;
  syncScope();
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
  $('scVoxelOpen').disabled = $('sculptRemesh').disabled;
  $('sculptPartsBtn').disabled = sc.busy;
  $('sculptStrand').disabled = !started || sc.busy;
  renderParts();
  // the three everyday keys; the others sit at their controls (X at X-Symmetrie, R in Netz, K / T in Teile,
  // Strg+Rad and [ ] at Größe, Strg+Z at Rückgängig, Tab at the mode)
  $('sculptHint').replaceChildren(...(started ? [['LMT', 'Modellieren'], ['Shift', 'Glätten'], ['Alt', 'Richtung umkehren']] : [])
    .map(([k, t]) => { const s = document.createElement('span'); const kb = document.createElement('kbd'); kb.textContent = k; s.append(kb, t); return s; }));
  maskControls();
  hooks.groomRender?.();
}
sc.onChange = render;

function fillObjects() {
  const sel = $('sculptObj');
  const previous = sel.value;
  const names = sculptable();
  sel.replaceChildren(...names.map((n) => new Option(n, n)));
  if (names.includes(previous)) sel.value=previous;
  sel.disabled = !names.length;
  $('sculptStart').disabled = sc.busy || !names.length;
  sel.closest('.scstart-row').hidden = !names.length;
  const pick = $('sculptPick');
  pick.querySelector('h3').textContent = names.length ? 'Mesh zum Formen' : 'Noch kein Mesh zum Sculpten';
  pick.querySelector('p').textContent = names.length ? 'Wähle ein vorhandenes Mesh oder starte mit einer Form.'
    : mk.list.length ? (window.chiselLang==='en'?'Select a free mesh in Edit, then choose Sculpt. Esc to return.':'Freies Netz in Edit auswählen und Sculpt öffnen. Mit Esc zurück.')
    : 'Starte mit einem Blob oder gehe mit Esc zurück.';
}

let entering = false;
export async function enterSculpt() {
  if (mk.objModal || mk.partSaving || sc.on) return;
  const selected = mk.nativePart?.info.object;
  if (ui.mode !== 'full') { showError('Sculpten geht im Full Mode.'); return; }
  if (entering || changingGeometry(mk)) return;
  let data;
  entering = true;
  try { data = await borrow(); }
  catch (error) { maskStatus(reason(error),true); updateMaskBar(); return; }
  finally { entering = false; }
  if (sc.on || ui.mode !== 'full' || changingGeometry(mk)) return;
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
  if (selected) $('sculptObj').value=selected;
  refreshParts();
  loadThreads();
  updateMaskBar();
  render();
  sculptStatus('');
  if (data) await start(data.object,data);
  else if (selected && !mk.sel) await start(selected);
}

/** the part lists without strand meshes, once Blender has said which meshes are strands */
async function refreshParts() {
  try {await loadStrandMeshes();} catch (err) {sculptStatus(err.message,true);return;}
  if (sc.on) { fillObjects(); renderParts(); }
}

/** leave Sculpt mode; unsaved strokes are written to Blender first unless discard */
export async function exitSculpt({ discard = false, explicit = false, toEdit = false } = {}) {
  if (!sc.on) return true;
  if (sc.busy || sm.draft || hooks.sculptStrokeActive?.() || $('scLeave').open) return false;
  if (mk.sculptEditId && !discard) {
    if (th.on || sc.strandMode) { sculptStatus(window.chiselLang==='en'?'Finish the current tool first.':'Aktives Werkzeug zuerst abschließen.',true); return false; }
    sc.busy=true;
    try {
      await validateReturn();
      if (!explicit) {
        const action=await decide(toEdit);
        if (action==='cancel') return false;
        discard=action==='discard';
        if (!discard) await validateReturn();
      }
    } catch (err) { sculptStatus(reason(err),true); return false; }
    finally { sc.busy=false; }
  }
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
    if (mk.sculptEditId) await loadMasks();
    sc.dirty = false;
    if (res.strandBinding) sm.strandBinding = res.strandBinding;
    if (res.strandWarning) showError(res.strandWarning);
    else sculptStatus('');
    loadVersion(res.version);
    return true;
  } catch (err) {
    sculptStatus(err instanceof TypeError ? 'No save confirmation. Check Versions before retrying.' : err.message, true);
    return false;
  } finally {
    sc.busy = false;
    render();
  }
}

/** sculpt this part from now on (its points from Blender); the undo list starts again */
sm.reload = async (name,data) => {
  await loadMesh(name,data);
  sc.joinRedo=null;
  sc.undo = [];
  sc.lost = false;
  sc.dirty = false;
};

async function start(name,data) {
  sc.busy = true;
  render();
  sculptStatus('Lade das Netz …');
  try {
    await sm.reload(name,data);
    sculptStatus(sm.warnings.join(' · '));
  } catch (err) {
    sculptStatus(reason(err), true);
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
    const res = await api('/api/sculpt/blob', { method: 'POST', body: JSON.stringify({ detail: Number(document.querySelector('[name="sculptDetail"]:checked').value) }) });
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
  if (await exitSculpt({explicit:true})) setMaskMode(mode);
}
$('sculptDone').addEventListener('click', finishOrBack);
$('sculptDiscard').addEventListener('click', () => {
  if (confirm('Alle Striche seit dem Start verwerfen?')) exitSculpt({ discard: true });
});
$('sculptUndo').addEventListener('click', () => undo());
$('sculptRadius').addEventListener('input', (e) => sc.setRadius(Number(e.target.value)));
$('sculptStrength').addEventListener('input', (e) => { if (sm.draft) sm.draft.weight = Number(e.target.value)/100;
  else { sc.strength = Number(e.target.value) / 100; remember(); }
  render(); });
$('sculptMirror').addEventListener('change', (e) => { sc.mirror = e.target.checked; remember(); render(); });
for (const btn of $('sculptDir').querySelectorAll('button')) {
  btn.addEventListener('click', () => { sc.sub = btn.dataset.dir === 'sub'; remember(); render(); });
}
async function leaveFor(mode) {
  if (mode === 'sculpt') return;
  const linked = mk.sculptEditId;
  if (mode==='edit' && sm.mesh) {
    $('sculptModeSel').value='sculpt';
    if(sc.busy||hooks.sculptStrokeActive?.())return;
    if(sm.draft||th.on){
      sculptStatus(window.chiselLang==='en'?'Finish the current tool first.':'Aktives Werkzeug zuerst abschließen.',true);
      return;
    }
    // An idle Strand editor must not swallow the Edit tab. Keep unsaved curves guarded.
    if(sc.strandMode && !hooks.leaveStrand())return;
  }
  if (mode==='edit' && sm.mesh && !linked) {
    sc.busy=true;
    try {
      const {editPart}=await import('./catalog.js');
      const run=action=>editPart(sm.obj,action,sm.revision);
      await run('check');
      const choice=await decide(true);
      if(choice==='cancel')return;
      const row=await run('edit');
      binding({editId:row.id,editStamp:row.stamp,editAttributes:row.bound});
      sm.revision=row.revision;
      sc.busy=false;
      if(!await exitSculpt({discard:choice==='discard',explicit:true}))return;
      resumeEdit();updateMaskBar();return;
    } catch(err){sculptStatus(reason(err),true);return;}
    finally{sc.busy=false;render();}
  }
  if (await exitSculpt({toEdit:mode==='edit'})) {
    if (linked && mode==='edit') resumeEdit();
    else setMaskMode(mode);
  }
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
hooks.leaveForEdit = () => leaveFor("edit");
// leaving Full Mode saves what was sculpted
(hooks.mode ||= []).push((mode) => { if (mode !== 'full' && sc.on) exitSculpt(); else render(); });
$('sculptEnter').addEventListener('click', enterSculpt);
// a new step was loaded while sculpting (e.g. the blob): hide the object of model.glb again
(hooks.modelLoaded ||= []).push(() => { if (sc.on) { rehide(); fillObjects(); renderParts(); refreshParts(); } });

window.addEventListener('keydown', (e) => {
  if (!sc.on || sc.busy || $('voxelDialog').open || isTyping(e.target) || sc.strandMode) return;
  const key = e.key.toLowerCase();
  // While navigating Parts, Tab belongs to the focused controls, not the canvas.
  if(key==='tab' && e.target.closest?.('#sculptDrawer, .scmenu, #sculptTools, .scQuick'))return;
  if(e.target.closest?.('#scPinned, #scDetails, .scQuick, .scBrushWheel') && !['Escape','Tab'].includes(e.key) && (e.target.tagName==='INPUT' || ['Enter',' '].includes(e.key)))return;
  let done = true;
  if ((key === 'escape' || ((e.ctrlKey || e.metaKey) && key === 'z')) && hooks.cancelFixedStroke?.()) { e.preventDefault(); return; }
  if ((e.ctrlKey || e.metaKey) && key === 'z' && e.shiftKey && sc.joinRedo) hooks.swapJoin(sc.joinRedo,'redo');
  else if ((e.ctrlKey || e.metaKey) && key === 'z') undo();
  else if (e.ctrlKey || e.metaKey || e.altKey) done = false;
  else if (key === 'escape' && !sm.mesh) finishOrBack();
  else if (key === 'escape' && sm.wheelMaskId && !sc.marked.size &&
    !e.defaultPrevented && !document.querySelector('dialog[open],.scmenu:not([hidden]):not([popover]),.scmenu:popover-open,#sculptNetMenu:not([hidden]),#scDisplay:not([hidden]),#refStudio:not([hidden])')) deselectMask();
  else if (key === 'tab') { exitSculpt().then((ok) => { if (ok) setMaskMode('object'); }); }
  else if (sm.look?.opacity === 0) return;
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
