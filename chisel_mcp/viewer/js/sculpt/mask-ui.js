// SPDX-License-Identifier: AGPL-3.0-or-later
import { $, api, hooks, isTyping } from '../core.js';
import { vp, controls } from '../scene.js';
import { changed, sm } from './mesh.js';
import { sc, sculptStatus, pushUndo, undo } from './state.js';
import { th } from './threads.js';
import { setDrawer, setNetMenu } from './studio.js';
import { clearProtection, protection, invertProtection } from './brushmask.js';
import { activeMask, encodeWeights, installMasks, isolate } from './mask-surface.js';
import { setBand } from './mask-band.js';
import { cancelArea } from './mask-region.js';

const wheel = $('scMaskWheel');
const bandSwitch = $('scMaskBand');
bandSwitch.onchange = () => {
  if (!sm.isolation || !available()) return;
  const ok = setBand(sm,bandSwitch.checked);
  bandSwitch.checked = !!sm.isolation.band;
  wheel.hidden = true;
  sculptStatus(!ok ? label('Kein angrenzender Bereich.', 'No adjacent surface.') :
    bandSwitch.checked ? label('Umgebung nur zur Ansicht.', 'Surrounding strip is view only.') : '', !ok);
};
const name = $('scMaskName');
export const label = (de,en) => window.chiselLang==='en' ? en : de;
export const available = () => sc.on && sm.mesh && !sc.busy && !sc.strandMode && !sc.ballMode && !th.on;
const noArea = () => sculptStatus(label('Mindestens ein ganzes Dreieck markieren.', 'Mask at least one complete triangle.'),true);

export function beginMask(edit = false) {
  if (!available() || sm.draft || !sm.mesh.visible) return;
  hooks.cancelFixedStroke?.();
  setNetMenu(false);
  setDrawer(true,false);
  const row = edit && activeMask(sm);
  const left = controls.mouseButtons.LEFT;
  sm.draft = {restoreButtons:()=>{controls.mouseButtons.LEFT=left;}, id:row?.id, mode:'brush', weight:1, undo:sc.undo, isolated:!!sm.isolation, band:!!sm.isolation?.band};
  controls.mouseButtons.LEFT = null;
  sc.undo = [];
  isolate(sm,false);
  if (!row) clearProtection(sm);
  protection(sm,new Float32Array(sm.count)).tint.visible = true;
  sm.paintMask = true;
  name.value = row?.name || '';
  sculptStatus('');
  sc.onChange?.();
}

function finish(data, saved) {
  const draft = sm.draft;
  hooks.endMaskStroke?.();
  cancelArea();
  draft.restoreButtons();
  sc.undo = draft.undo;
  sm.draft = null;
  if (saved) sm.fixed = null;
  if (!installMasks(sm,data,draft.isolated && (!saved || !!draft.id))) noArea();
  else {
    if (draft.band && sm.isolation) setBand(sm,true);
    if (saved) sm.wheelMaskId = activeMask(sm)?.id;
    sculptStatus(saved ? label('Maske gespeichert.','Mask saved.') : '');
  }
  sc.onChange?.();
}

// A protection change validates prior strokes without saving them.
export async function changeMask(action, args={}) {
  if (!available() || (sm.draft && action!=='save')) return;
  const old = sm.savedMasks;
  sc.busy = true;
  sc.onChange?.();
  try {
    const locking = ['save','enabled','delete'].includes(action);
    const pending = locking && sc.dirty ? changed() : undefined;
    const data = await api('/api/sculpt/masks', {method:'POST',body:JSON.stringify({
      action, object:sm.obj, revision:sm.revision, generation:old.generation, pending, ...args
    })});
    if (sm.savedMasks !== old) return;
    if (locking) sm.prior = data.prior;
    if (action==='save') { finish(data,true); return; }
    else if (['activate','delete'].includes(action)) {
      sm.fixed = null;
      installMasks(sm,data);
      sm.wheelMaskId = action==='activate' ? activeMask(sm)?.id : null;
    } else if (action==='enabled') {
      sm.fixed = null;
      const band = !!sm.isolation?.band;
      installMasks(sm,data,!!sm.isolation);
      if (band && sm.isolation) setBand(sm,true);
    } else {
      sm.savedMasks = data;
      if (action==='visible') sm.mask.tint.visible = activeMask(sm).visible;
    }
    sculptStatus('');
  } catch (err) {
    sculptStatus(window.chiselT(err.message), true);
  } finally {
    sc.busy = false;
    sc.onChange?.();
  }
}

function save() {
  if (!sm.draft || sc.busy || !sm.mesh.visible) return;
  if (!name.value.trim()) { name.focus(); return; }
  if (!sm.mask.bits.some(Boolean)) {
    sculptStatus(label('Zuerst Schutz aufmalen.', 'Paint protection first.'), true);
    return;
  }
  hooks.endMaskStroke?.();
  cancelArea();
  changeMask('save',{id:sm.draft.id,name:name.value.trim(),weights:encodeWeights(sm.mask.bits)});
}

$('scMaskOpen').onclick = () => beginMask(!!activeMask(sm));
$('scMaskNew').onclick = () => beginMask();
$('scMaskSave').onclick = save;
$('scMaskClose').onclick = () => finish(sm.savedMasks,false);
$('scMaskClear').onclick = () => {
  pushUndo(true);
  sm.mask.bits.fill(0);
  sm.mask.attr.clearUpdateRanges?.();
  sm.mask.attr.needsUpdate = true;
};
$('scMaskInvert').onclick = () => { pushUndo(true); invertProtection(sm); };
const modes = $('scMaskPanel').querySelectorAll('[data-correction]');
for (const b of modes) b.onclick = () => {
  cancelArea();
  sm.draft.mode = b.dataset.correction;
  sc.onChange?.();
};

export function maskControls() {
  const drafting = !!sm.draft;
  const ok = available();
  if (!ok || drafting) wheel.hidden = true;
  $('scMaskNew').disabled = $('scMaskOpen').disabled = !ok || drafting || !sm.mesh.visible;
  $('scMaskNew').hidden = !sm.mesh || drafting;
  $('scMaskPanel').hidden = !drafting;
  $('sculptNetBtn').classList.toggle('masked',!!sm.namedLocks);
  modes[0].textContent = label('Pinsel','Brush');
  for (const b of modes) b.setAttribute('aria-pressed', String(b.dataset.correction===sm.draft?.mode));
  for (const b of $('scMaskPanel').querySelectorAll('button,input')) b.disabled = sc.busy;
  for (const id of ['sculptDir','sculptBrushes']) {
    $(id).hidden = $(id).previousElementSibling.hidden = drafting;
  }
  $('scWeightName').textContent = drafting ? label('Maskengewicht','Mask weight') : window.chiselT('Stärke');
  $('sculptModeSel').disabled = $('sculptDiscard').disabled = drafting || sc.busy;
  if (drafting) {
    for (const id of ['sculptBall','sculptThreads','sculptDone','sculptRemesh','scVoxelOpen']) $(id).disabled=true;
    $('sculptHint').textContent = label('Ziehen · markieren    Alt · abnehmen    Esc · verwerfen','Drag · mark    Alt · remove    Esc · discard');
  }
}

export function openMaskWheel(e) {
  const m = activeMask(sm);
  if (!available() || !m || sm.draft) return false;
  // All enabled masks protect. Only an explicitly selected
  // row owns the viewport menu, and only for this loaded object.
  if (e.target.closest('[data-mask-wheel]')) {
    sm.wheelMaskId = m.id;
    sc.onChange?.();
  }
  if (sm.wheelMaskId !== m.id) return false;
  wheel.classList.toggle('isolated',!!sm.isolation);
  bandSwitch.parentElement.hidden = !sm.isolation;
  bandSwitch.checked = !!sm.isolation?.band;
  $('scMaskBandLabel').textContent = label('Umgebung zeigen','Show surroundings');
  $('scMaskContext').textContent = sm.isolation ? label('Isoliert','Isolated') : label('Aktive Maske','Active mask');
  const r = vp.getBoundingClientRect();
  wheel.hidden=false;
  wheel.style.left=Math.max(0,Math.min(e.clientX-r.left-wheel.offsetWidth/2,r.width-wheel.offsetWidth))+'px';
  wheel.style.top=Math.max(0,Math.min(e.clientY-r.top-wheel.offsetHeight/2,r.height-wheel.offsetHeight))+'px';
  $('scActiveName').textContent=m.name;
  const actions = [
    ['Bearbeiten','Edit',()=>beginMask(true)],
    m.enabled ? ['✓ Schutz an','✓ Protection on',()=>changeMask('enabled',{id:m.id})] :
      ['Schutz aus','Protection off',()=>changeMask('enabled',{id:m.id})],
    m.visible ? ['Markierung aus','Overlay off',()=>changeMask('visible',{id:m.id})] :
      ['Markierung an','Overlay on',()=>changeMask('visible',{id:m.id})],
    [sm.isolation?'Alles zeigen':'Isolieren',sm.isolation?'Show all':'Isolate',()=>{
      if (!isolate(sm,!sm.isolation)) noArea();
      else sculptStatus(sm.isolation && m.enabled ? label('Isoliert · Zum Formen Schutz ausschalten.','Isolated · Turn off protection to sculpt.') : '');
      sc.onChange?.();
    }]
  ];
  wheel.querySelectorAll('button').forEach((b,i)=>{
    const [de,en,fn]=actions[i];
    b.textContent=label(de,en);
    if (i===0) b.disabled = !sm.mesh.visible;
    if (i===1) {
      b.setAttribute('aria-pressed',String(m.enabled));
      b.title=m.enabled?label('Schutz ausschalten','Turn off protection'):label('Schutz einschalten','Turn on protection');
    }
    b.onclick=()=>{wheel.hidden=true;fn();};
  });
  return true;
}

export function deselectMask() {
  if (!available() || sm.draft || !sm.wheelMaskId) return;
  sm.wheelMaskId = null;
  wheel.hidden = true;
  sc.onChange?.();
}

$('sculptParts').addEventListener('click', e=>{
  if (!e.target.closest('button,select,[data-part]')) deselectMask();
});

window.addEventListener('pointerdown', e=>{
  if (wheel.hidden || wheel.contains(e.target)) return;
  wheel.hidden=true;
  if (e.button===0 && e.target.tagName==='CANVAS') {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
},true);
window.addEventListener('keydown',e=>{
  if (!sc.on) return;
  if (!wheel.hidden && e.key==='Escape') wheel.hidden=true;
  else if (sm.draft && !sc.busy) {
    if (e.key==='Escape') finish(sm.savedMasks,false);
    else if (e.key==='Enter' && !e.isComposing && e.target.tagName!=='BUTTON') save();
    else if (isTyping(e.target) || ['Tab','[',']','x','X',' '].includes(e.key)) return;
    else if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z') undo();
    else if (e.ctrlKey || e.metaKey || e.key.length!==1) return;
  } else return;
  e.preventDefault();
  e.stopImmediatePropagation();
},true);
