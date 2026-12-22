// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, hooks, ui } from '../core.js';
import { chooseBlend } from '../blendopen.js';
import { beginOriginAt, folderById } from '../folders.js';
import { paint } from '../paint.js';
import { gl, onGuides } from '../guides/state.js';
import { setGuideTool } from '../guides/tool.js';
import { actions, editContext } from './editactions.js';
import { installGroups, renderGroups } from './grouppanel.js';
import { installEditMenu } from './editmenu.js';
import { workspace, changingGeometry } from './workmode.js';
import { fold, mk, referenceMesh, renderer, vp } from '../scene.js';
import { maskStatus, setMaskMode, startCreate, updateMaskBar } from './bar.js';
import './editfoot.js';
import './quickrow.js';
import { installStarters } from './startermenu.js';
import { installEditRadial } from './editradial.js';
import { previewInput } from './modview.js';
import { ring } from './rings.js';
import { selectionFor } from './selection.js';
import { startLoopCut } from './loopcut.js';
import { startBox } from './select.js';
import { setTool } from './tools.js';

const moves = new Map();
// Move live controls: DOM identity, handlers, and values survive switching studio/mode.
function dock(node, target) {
  if (node.parentNode === target) return;
  if (!moves.has(node)) {
    const home = document.createComment(node.id || node.className);
    node.before(home);
    moves.set(node, home);
  }
  target.append(node);
}
function restore() {
  for (const [node, home] of moves) { home.replaceWith(node); }
  moves.clear();
}

const drawer = $('editParts'), net = $('editNet'), display = $('editDisplay');
const tools = $('editTools'), toggle = $('editToolsToggle');
const shapeToggle = $('editShapeToggle'), shapes = $('editShapes');
const groupMenu=$('groupMenu'), groupToggle=$('groupTool');
const menus = new Map([[$("draftSnapToggle"),$("draftSnapMenu")],[groupToggle,groupMenu],[shapeToggle,shapes], [toggle,tools], [$('editNetToggle'),net], [$('editDisplayToggle'),display], [$('editPartsToggle'),drawer]]);
function opened(pane) {
  menu.resetPanel();
  if (pane === groupMenu) groupMenu.style.left=Math.max(8,Math.min(groupToggle.offsetLeft,window.innerWidth-344))+'px';
  if (pane === tools) {
    updateMaskBar(); // Recheck the current evaluated cage after a delayed modifier response.
    tools.style.left = Math.max(8, Math.min(toggle.offsetLeft, window.innerWidth - 344)) + 'px';
  }
  for (const [button, panel] of menus) {
    panel.hidden = panel !== pane;
    button.setAttribute('aria-expanded', String(!panel.hidden));
  }
}
for (const [button, panel] of menus) button.addEventListener('click', () => opened(panel.hidden ? panel : null));
document.addEventListener('pointerdown', (e) => {
  for (const [button, panel] of menus) {
    if (!panel.hidden && panel !== drawer && !panel.contains(e.target) && !button.contains(e.target)) opened(null);
  }
}, true);
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || !active || mk.modal || mk.drag) return;
  if (!armingOrigin && display.hidden && net.hidden && tools.hidden && groupMenu.hidden && shapes.hidden && $('draftSnapMenu').hidden) return;
  armOrigin(false);
  opened(null);
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

const actionRow = $('editActionRow');
const cut = $('maskSplit');
const menu = installEditMenu(actions, () => opened(null), () => opened(tools));
const closeRadial = installEditRadial(menu);
const mainEye = $('mainEye'), mainVisible = $('editMainVisible');
function syncMainEye() { mainVisible.setAttribute('aria-pressed', mainEye.getAttribute('aria-pressed')); }
mainVisible.addEventListener('click', () => { mainEye.click(); syncMainEye(); });
new MutationObserver(syncMainEye).observe(mainEye, {attributeFilter:['aria-pressed']});
syncMainEye();
const fixed = $('editFixed');
const magnet = $('transformMagnet');
function install() {
  dock($('maskBar'), $('editHeadOptions'));
  dock(cut, actionRow);
  dock($('maskSelMode'), fixed);
  dock(magnet.closest('label'), fixed);
  dock($('transformTarget'), fixed);
  fixed.append($('draftSnapToggle'),$('editInfluence'));
  dock($('maskTools'), $('editMore'));
  dock($('layersCard'), drawer);
  dock($('maskProps'), drawer);
  dock($('guideProps'), drawer);
  dock($('mainRow'), $('layersCard').querySelector('.layertree'));
  $('layersCard').querySelector('.layertree').prepend($('mainRow'));
  dock($('editOrganize'), net);
  dock($('checkSec'), net);
  net.append($('uvToggle'));
  dock($('editGenerate'), net);
  dock($('cleanPoles').closest('label'), display);
  dock($('mainOpacity').closest('label'), display);
  dock($('mainLook'), display);
  dock($('shading'), display);
  dock($('editMaskDisplay'), display);
  dock($('rigidAxis').closest('label'), $('editPlanarTools'));
  dock($('maskSymmetrize'), $('editPlanarTools'));
  $('editGenerate').open = true;
  $('editMaskDisplay').open = true;
}

let active = false, armingOrigin = false;
let current = null, lastGuide = null, guideProperties = false;
const updateStarters = installStarters(shapeToggle, shapes, () => { armOrigin(false); opened(null); });
function armOrigin(on) {
  armingOrigin = on;
  $('editOrigin').setAttribute('aria-pressed', String(on));
  vp.classList.toggle('edit-placing-origin', on);
}
$('editOpenTemplate').addEventListener('click', async () => {
  if (await chooseBlend()) setMaskMode('retopo');
});
$('uvToggle').addEventListener('click', () => opened(null));
const groupColors = $('editGroupColors');
groupColors.addEventListener('change', () => {
  mk.groupColors = groupColors.checked;
  for (const m of mk.list) if (m.grouped) mk.dirty.add(m.id);
});
$('editOrigin').addEventListener('click', () => {
  armOrigin(!armingOrigin);
  maskStatus(armingOrigin ? 'Ursprung: auf die Modelloberfläche klicken.' : '');
});
vp.addEventListener('pointerdown', (e) => {
  if (!armingOrigin || e.button !== 0 || e.target !== renderer.domElement) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (!beginOriginAt(e)) { maskStatus('Für den Ursprung direkt auf die sichtbare Modelloberfläche klicken.', true); return; }
  armOrigin(false);
  maskStatus('');
}, true);

function beginDraft(rings) {
  armOrigin(false);
  if (mk.creating) {
    if (mk.creating.saving || mk.creating.pts.length || mk.creating.rings?.length || mk.drag) return;
    mk.creating.rings = rings ? [] : null;
    setTool(rings ? 'rings' : 'edit');
    return;
  }
  const folder = folderById(fold.sel) || folderById(current?.folder);
  if (!folder) {
    armOrigin(true);
    maskStatus('Zuerst auf der Modelloberfläche einen Ursprung setzen oder einen Ordner unter „Teile“ wählen.');
    return;
  }
  setTool(rings ? 'rings' : 'edit');
  startCreate(folder.id);
}
$('editPlane').addEventListener('click', () => beginDraft(false));
$('editRings').addEventListener('click', () => {
  if (current && !mk.creating) setTool('rings');
  else beginDraft(true);
});
$('editSelect').addEventListener('click', () => {
  if (mk.creating) beginDraft(false); else setTool('edit');
});
$('editBox').addEventListener('click', () => {
  if (mk.knife || mk.drag || mk.modal || mk.creating || mk.joinPending) return;
  setTool('edit');
  startBox();
});
$('editGrab').addEventListener('click', () => menu.run('grab'));
$('editExtrude').addEventListener('click', () => menu.run('extrude'));
$('editLoop').addEventListener('click', () => {
  setTool('edit');
  startLoopCut(true);
});
$('editKnife').addEventListener('click', () => setTool('knife'));
function switchStudio(mode) {
  if (changingGeometry(mk) || gl.draft || gl.drag || gl.moving || shapeToggle.dataset.pending) {
    maskStatus('Laufende Bearbeitung zuerst bestätigen oder abbrechen.', true);
    return;
  }
  if (gl.on) setGuideTool(false);
  if (mode === 'sculpt') hooks.enterSculpt?.();
  else setMaskMode(mode);
}
for (const [id,mode] of Object.entries({editObject:'object',editSculpt:'sculpt',editHere:'edit',editRetopo:'retopo'}))
  $(id).addEventListener('click', () => switchStudio(mode));
$('editStudioDone').addEventListener('click', () => {
  if (gl.on) $('guideDone').click();
  else if (mk.creating) $('maskDone').click();
  else $('fullDone').click();
});

function maskProperties(m, idle) {
  const e = idle && m && !previewInput(m) ? selectionFor(m) : null;
  const surfaces = e?.mode === 'f' && e.selected.size;
  const free = new Set(m?.form_rules?.free || []);
  const smooth = new Set(m?.smooth?.points || []);
  const bindings = surfaces ? [...e.selected].map(fi => free.has(fi) ? 'ruleFree' :
    m.faces[fi]?.every(i => smooth.has(i)) ? 'ruleSmooth' : 'ruleSurface') : [];
  for (const id of ['ruleSurface','ruleSmooth','ruleFree','rigidFlat']) {
    const button = $(id);
    button.disabled = !surfaces;
    if (id !== 'rigidFlat') button.setAttribute('aria-pressed', String(!!bindings.length && bindings.every(x => x === id)));
  }
}

function update(m, draft, preparing) {
  const shown = ui.mode === 'full' && !mk.sculpting && (!!m || !!draft || preparing || gl.on);
  if (shown) hooks.objectStudio?.(true);
  if (shown !== active) {
    active = shown;
    document.body.classList.toggle('edit-studio', active);
    for (const id of ['editStudioHead','editShelf','editViewButtons']) $(id).hidden = !active;
    if (active) install();
    else {
      restore();
      hooks.closeUv?.();
      closeRadial();
      opened(null);
      armOrigin(false);
      $('editMeshScope').hidden = true;
      $('editFormTitle').textContent = 'Form';
      const canSelect = !!m && !draft;
      for (const b of $('maskSelMode').querySelectorAll('button')) b.disabled = !canSelect;
      magnet.disabled = $('transformTarget').disabled = false;
      for (const id of ['ruleSurface','ruleSmooth','ruleFree','rigidFlat']) {
        $(id).disabled = false; $(id).removeAttribute('aria-pressed');
      }
    }
  }
  if (!active) {
    renderGroups(null,false);
    if (document.body.dataset.meshMode) $('editLayersTitle').textContent = 'Ursprünge und Masken';
    delete document.body.dataset.meshMode;
    hooks.objectStudio?.(false); return;
  }
  const mode = draft || gl.on ? 'retopo' : workspace(m, mk.prepareMask);
  const free = mode === 'edit';
  if (document.body.dataset.meshMode !== mode) {
    document.body.dataset.meshMode = mode;
    dock($('transformTarget'),free?$('snapMeshTarget'):fixed);
    dock($('transformFeedback'),free ? vp : $('maskOpts').querySelector('[data-opts="edit"]'));
    opened(null);
    armOrigin(false);
    hooks.closeUv?.();
    $('editHere').setAttribute('aria-pressed', String(free));
    $('editRetopo').setAttribute('aria-pressed', String(!free));
    $('editStudioHead').setAttribute('aria-label', free ? 'Edit' : 'Retopo');
    $('editLayersTitle').textContent = free ? 'Netze' : 'Ursprünge und Masken';
    if (free && (ring.on || (mk.tool !== 'edit' && !mk.knife && !mk.drag))) setTool('edit');
  }
  if (m !== current) {
    $('smoothMm').value = m?.smooth?.mm ?? $('smoothMm').defaultValue;
    guideProperties = gl.on || (!m && !!gl.sel);
    current = m;
  }
  if (gl.sel !== lastGuide || gl.on) {
    lastGuide = gl.sel;
    guideProperties = gl.on || !!gl.sel;
  }
  drawer.classList.toggle('guide-properties', !free && guideProperties);
  const busy = !!(mk.modal || mk.drag || mk.joinPending || draft?.saving);
  updateStarters(!free || busy || !!draft || !!gl.on);
  $('editMeasures').hidden = !m?.grouped || !m.space;
  $('editGroupColorsRow').hidden = !m?.grouped;
  const started = !!(draft?.pts.length || draft?.rings?.length);
  $('editOpenTemplate').hidden = free || !!referenceMesh || !!draft || gl.on;
  $('editOrigin').disabled = free || !referenceMesh || busy || !!draft || gl.on;
  $('editPlane').disabled = free || !referenceMesh || busy || started || gl.on;
  $('editRings').disabled = free || !referenceMesh || busy || started || gl.on;
  $('editSelect').disabled = !m || busy || !!draft || gl.on;
  $('editBox').hidden = !free;
  $('editBox').disabled = $('editSelect').disabled || !!mk.knife || !!mk.modPreview;
  $('editBox').setAttribute('aria-pressed', String(mk.modal?.kind==='box'));
  $('editKnife').disabled = !m || busy || !!draft || gl.on;
  $('maskSelMode').hidden = false;
  const noSelection = !m || busy || !!draft || gl.on;
  for (const b of $('maskSelMode').querySelectorAll('button')) b.disabled = noSelection;
  magnet.disabled = $('transformTarget').disabled = noSelection;
  $('editXray').checked = !!mk.xray;
  $('editXray').disabled = noSelection;
  const prop = $('editInfluence');
  prop.hidden = !m || !!draft || gl.on;
  prop.disabled = !!(noSelection || previewInput(m));
  prop.setAttribute('aria-pressed',String(!!mk.proportional && !previewInput(m)));
  $('editMore').hidden = !m || !!draft || gl.on;
  const tool = armingOrigin ? '' : draft ? (draft.rings ? 'rings' : '') : m ? mk.tool : ring.on ? 'rings' : 'edit';
  $('editSelect').setAttribute('aria-pressed', String(tool === 'edit' && (!free || !mk.modal)));
  $('editKnife').setAttribute('aria-pressed', String(tool === 'knife'));
  $('editRings').setAttribute('aria-pressed', String(tool === 'rings'));
  $('editStudioDone').disabled = busy || (!!draft && $('maskDone').disabled);
  $('uvToggle').disabled = !mk.list.length || !!draft || gl.on || busy;
  $('editNetToggle').disabled = (!m && !mk.list.length) || !!draft || gl.on || busy;
  if ($('editNetToggle').disabled && !net.hidden) opened(null);
  $('editMeshScope').hidden = !m;
  $('editMeshScope').textContent = m ? 'Aktive Maske: ' + m.name : '';
  $('editFormTitle').textContent = m ? 'Form · ' + m.name : 'Form';
  $('editMeshScope').dataset.noi18n = '';
  $('editFormTitle').dataset.noi18n = '';
  toggle.disabled = busy || !!draft || gl.on || paint.on || !!mk.knife;
  if (toggle.disabled && !tools.hidden) opened(null);
  const {visible, selection, hint} = editContext(m, !toggle.disabled && mk.tool === 'edit');
  menu.render(visible, selection, hint);
  renderGroups(m,!toggle.disabled && mk.tool === 'edit' && !mk.modPreview);
  groupToggle.hidden=!free;
  if (!m) groupToggle.disabled=true;
  if ((!free || groupToggle.disabled) && !groupMenu.hidden) opened(null);
  for (const [id,kind] of [['editGrab','grab'],['editExtrude','extrude'],['editLoop','loopcut']]) {
    const b = $(id);
    b.hidden = !free;
    b.disabled = !free || !m || toggle.disabled || (kind === 'loopcut'
      ? !m.faces.some(f => f.length === 4) : !visible.has(kind));
    b.setAttribute('aria-pressed', String(mk.modal?.kind === kind));
  }
  maskProperties(m, !busy && !draft);
  return visible;
}

installGroups(() => opened(drawer),()=>opened(null));
hooks.maskStudio = update;
onGuides(updateMaskBar);
(hooks.modelLoaded ||= []).push(updateMaskBar);
updateMaskBar();
