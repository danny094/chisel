// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { $, api, hooks, showError, ui } from '../core.js';
import { folderById, renderFolders } from '../folders.js';
import { snap } from '../gizmo.js';
import { faceNewell } from './draw.js';
import { insertOnEdge, pushHistory, snapshot } from './edit.js';
import { saveMask } from './save.js';
import { drawCreation, mirroredCorner, nearestBorderEdge } from './snap.js';
import { fromServer, maskById, masksOf } from './state.js';
import { ensureSurface, onMiddle } from './surface.js';
import { rememberSymmetry, unpaired } from './symmetry.js';
import { clearElements, selectionFor, setElements } from './selection.js';
import { cancelModal } from './select.js';
import { canFollow, translating } from './transformsnap.js';
import { planSplit, splitBanks } from './split.js';
import { edgesOf } from './pick.js';
import { refreshSelection } from './selview.js';
import { finishRingCreate, ring } from './rings.js';
import { presented } from './mirrorcheck.js';
import { mirrorFrame, mirrorVisible } from './editmirror.js';
import { changingGeometry, freeMesh, workspace } from './workmode.js';
import { editActive, objectMode, preparingMask, updateObjBar, updateObjCard } from './objmode.js';
import { PALETTE } from '../paint.js';
import { applyShading, camera, controls, fold, mk, root, toBlender, vp } from '../scene.js';

// ---- the head bar (options of the active tool), the tool strip, the key line below and the properties on the right
let statusTimer = 0;
let boundaryWarning;
export function maskStatus(text, error = false, context) {
  boundaryWarning = context;
  const el = $('maskStatus');
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('err', error);
  clearTimeout(statusTimer);
  if (text && !error) statusTimer = setTimeout(() => { el.hidden = true; }, 8000);  // notes fade, warnings stay
}

function hintSpans(list) {
  return list.map(([k, t]) => {
    const s = document.createElement('span');
    if (k) { const b = document.createElement('kbd'); b.textContent = k; s.append(b); }
    s.append(t);
    return s;
  });
}
function objKeys() {
  if (mk.nativePart && !mk.objModal) return [['G','verschieben'],['S','skalieren'],['Strg+Z','rückgängig']];
  if (mk.objModal?.part && mk.objModal.kind==='scale') return [['S','gleichmäßig skalieren'],['Enter','übernehmen'],['Esc','abbrechen']];
  const n = mk.objSel.size;
  if (mk.objModal) return [['Maus', { grab: 'verschieben', rotate: 'drehen', scale: 'skalieren' }[mk.objModal.kind]],
    ['X Y Z', 'Achse sperren'], ['Klick / Enter', 'übernehmen'], ['Rechtsklick / Esc', 'abbrechen']];
  return [['Klick', 'Maske wählen'], ['Umschalt+Klick', 'dazu / ab'], ['A', 'alle'],
    ...(n ? [['G R S', 'verschieben, drehen, skalieren'], ['Umschalt+D', 'duplizieren'], ['Strg+M', 'spiegeln'], ['M', 'in Ordner'],
      ['Strg+J', 'verbinden'], ['X', 'löschen'], ['Strg+Z', 'rückgängig'], ['Tab', 'bearbeiten']] : [['Doppelklick', 'bearbeiten']])];
}
// the mode menu in both head bars (Blender: top left of the 3D view); Tab switches as before
export function setMaskMode(mode) {
  if (changingGeometry(mk)) { maskStatus('Laufende Bearbeitung zuerst bestätigen oder abbrechen.',true); return; }
  if (mk.creating) cancelCreate();
  if (mode === 'edit' || mode === 'retopo') editActive(mode);
  else { mk.prepareMask = false; selectMask(null); }
}
document.querySelectorAll('[data-mode-select]').forEach((s) => s.addEventListener('change', () => {
  if (s.value === 'sculpt') { s.blur(); hooks.enterSculpt?.(); return; }  // sculpt/ui.js
  setMaskMode(s.value);
  s.blur();  // the keys belong to the 3D view again
  updateMaskBar();
}));
// Edit Mode selects points, edges or faces (1 / 2 / 3). Keep the vertex union for transforms on mode changes.
mk.selMode = 'v';
export function setSelMode(s) {
  if (mk.selMode !== s) {
    const m = maskById(mk.sel);
    if (m) selectionFor(m);
    clearElements();
    mk.selMode = s;
    if (m) setElements(m, [], null, mk.selPts);
  }
  mk.hover = null;
  document.querySelectorAll('#maskSelMode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sel === s)));
  const m = maskById(mk.sel);
  if (m) refreshSelection(m);
  mk.visDirty = true;  // the points show in point mode only (snap.js pointVis)
  updateMaskBar();
}
document.querySelectorAll('#maskSelMode button').forEach((b) => b.addEventListener('click', () => setSelMode(b.dataset.sel)));

for (const id of ['transformTarget','transformMagnet']) $(id).addEventListener('change', () => $(id).blur());

$('maskSplit').addEventListener('click', () => {
  const m = maskById(mk.sel);
  if (!m || mk.selMode !== 'e' || mk.tool !== 'edit' || mk.modal || mk.drag) return;
  let plan;
  try { plan = planSplit(m, selectionFor(m)?.selected, edgesOf(m), mk.list.filter(o => o !== m)); }
  catch (err) { maskStatus(err.message, true); return; }
  pushHistory(m, snapshot(m));
  splitBanks(m, plan);
  setElements(m, []);
  mk.pick = null;
  mk.hover = null;
  mk.dirty.add(m.id);
  saveMask(m);
  maskStatus('Kanten getrennt. Beide Schnittufer lassen sich unabhängig verschieben.');
});

// what the mouse and the keys do right now - Blender shows the same in its status bar
function keysFor(c, visibleActions) {
  if (c) return [
    c.rings ? ['Ziehen', 'Ring zeichnen'] : ['Klick', `Punkt setzen (${c.pts.length}/4)`],
    ...(!c.rings ? [['Ziehen', 'gesetzten Punkt verschieben']] : []),
    ['Rücktaste', 'letzten zurück'], ['Fertig / Enter', 'übernehmen'], ['Esc', 'abbrechen'],
  ];
  const md = mk.modal;
  if (md) {
    const falloff = md.influence ? [['Rad / + −', `Radius ${String(Number((md.influence.radius*1000).toPrecision(4))).replace('.', window.chiselLang === 'en' ? '.' : ',')} mm`]] : [];
    const done = [['Klick / Enter', 'übernehmen'], ['Rechtsklick / Esc', 'abbrechen']];
    if (md.kind === 'bevel') return [['Maus', 'weg von der Mitte = breiter'], ['Rad', 'Segmente'], ['1–9  + −', 'Segmente'], ['Klick / Enter', 'übernehmen'], ['Rechtsklick / Esc', 'abbrechen'], ['Mitte', 'Ansicht drehen']];
    if (md.kind === 'inset') return [['Maus', 'links/rechts = Breite'], ['Shift', 'fein'], ['Zahl', 'Breite in mm'], ['I', md.individual ? 'als Region' : 'jede Fläche einzeln'], ...done, ['Mitte', 'Ansicht drehen']];
    if (md.kind==='bridge') return [['Klick','Rand wählen'],['Mitte','Ansicht drehen'],['Enter','übernehmen'],['Esc','abbrechen']];
    if (md.kind === 'loopcut') return [['Rad', 'Anzahl der Schnitte'], ['1–9  + −', 'Anzahl'], ['Klick / Enter', 'schneiden'], ['Rechtsklick / Esc', 'abbrechen'], ['Mitte', 'Ansicht drehen']];
    if (md.follow && md.kind === 'grab') return [['X Y Z', 'Zugrichtung'], ['F', 'zur exakten Bewegung'], ...done];
    if (md.kind === 'grab' || md.kind === 'extrude') return [...falloff, ['X Y Z', 'Achse sperren'], ...(!md.fromDrag ? [['P', 'In dieser Ebene']] : []), ...(md.kind === 'extrude' && md.reference ? [['R', '90° zur Kante']] : []), ...(canFollow(md) ? [['F', 'Der Oberfläche folgen']] : []), ['Strg', 'Magnet umkehren'], ['B', 'Bezugspunkt wählen'], ...(md.kind === 'grab' ? [['G', 'Kantengleiten']] : []), ...done];
    if (md.kind === 'slide') return [['Maus', 'entlang der Kanten gleiten'], ...done];
    if (md.kind === 'rotate') return [...falloff,['Maus','drehen'],['X Y Z','Achse sperren'],['Zahl','Winkel in Grad'],...done];
    if (md.kind === 'box' && md.free) return [['Ziehen','Rahmen: auswählen'],['Umschalt+Ziehen','dazu'],['Alt+Ziehen','abwählen'],['Esc','abbrechen']];
    if (md.kind === 'scale') return [...falloff, ['X Y Z','Achse sperren'], ['Maus', 'weg von der Mitte = größer'], ...done];
    if (md.kind === 'box') return [['Ziehen', 'Rahmen: auswählen'], ['Umschalt+Ziehen', 'abwählen'], ['Esc', 'abbrechen']];
    if (md.kind === 'circle') return [['Malen', 'auswählen'], ['Umschalt+Malen', 'abwählen'], ['Rad', 'Kreisgröße'], ['Rechtsklick / Esc', 'fertig']];
  }
  if (mk.tool === 'rings') return [['Ziehen', 'Strich quer über Arm, Bein oder Finger'], ['', ring.pending ? 'erster Ring steht, jetzt den nächsten' : 'zwei Striche ergeben eine Röhre'], ['Mitte', 'Ansicht drehen'], ['Esc', 'zurück zu Auswählen']];
  if (mk.tool === 'knife') return mk.knife
    ? [['Klick', 'weiterer Punkt'], ['Ziehen', 'gerades Stück'], ['Enter', 'schneiden'], ['Esc', 'abbrechen']]
    : [['Klick', 'Linie beginnen / Kante = Ring schneiden'], ['Ziehen', 'gerade Linie'], ['Enter', 'schneiden'], ['Esc', 'zurück zu Auswählen']];
  if (mk.tool === 'relax') return [['Ziehen', 'glätten'], ['Mitte', 'Ansicht drehen'], ['Esc', 'zurück zu Auswählen']];
  if (mk.tool === 'fill') return [['Klick', 'auf einen Lochrand: Loch füllen'], ['Esc', 'zurück zu Auswählen']];
  const n = mk.selPts?.size || 0;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const chord = mac ? '⌘+Klick' : 'Strg+Klick';
  const path = [chord, 'kürzesten Pfad zum Ziel wählen'];
  const what = { v: 'Punkt', e: 'Kante', f: 'Fläche' }[mk.selMode];
  const del = { v: 'Punkte löschen', e: 'Kanten löschen', f: 'Flächen löschen' }[mk.selMode];
  if (n) return [[n === 1 ? '1 Punkt gewählt' : `${n} Punkte gewählt`, ''], path, ...(mk.moveTool ? [['Pfeil ziehen', 'entlang der Achse'], ['Kreis ziehen', 'frei']] : []), ['G', 'verschieben (G G gleiten)'], ...(freeMesh(maskById(mk.sel)) ? [['R','drehen']] : []), ['S', 'skalieren'], ['E', 'Auswahl herausziehen'], ['I', 'Flächen einfügen'], ['Strg+Rechtsklick', 'bis zur Maus'],
    ['M', 'zusammenführen'], ...(visibleActions?.has('connect') ? [['J', 'verbinden']] : []), ['X', del], ['Alt+A', 'nichts wählen']];
  return [['1 2 3', 'Punkt / Kante / Fläche'], ['Klick', `${what} wählen`], ['Umschalt+Klick', 'dazu'], path, ['Ziehen', `${what} verschieben`],
    ['Alt+Klick', 'Kantenschleife'], ['A B C L', 'auswählen'], ['K', 'Messer'], ['Strg+R', 'Ring-Schnitt'], ['F', workspace(maskById(mk.sel)) === 'edit' ? 'Rand füllen' : 'Loch füllen'],
    ['Umschalt+Ziehen', 'glätten'], ['Tab', 'Objektmodus']];
}

export function updateMaskBar() {
  const m = maskById(mk.sel);
  const c = mk.creating;
  if (boundaryWarning && (!m || m!==boundaryWarning.m || mk.tool!==boundaryWarning.tool ||
      boundaryWarning.selection!==selectionFor(m) || mk.selMode!==boundaryWarning.mode)) maskStatus('');
  const on = ui.mode === 'full' && (!!m || !!c);
  updateObjCard();
  const preparing = preparingMask();
  const obj = !on && objectMode();
  $('maskBar').hidden = !on;
  $('maskFoot').hidden = !on && !obj && !preparing;
  updateObjBar(obj || preparing);
  $('maskCreateTools').hidden = !preparing && !(on && c);
  const started = !!(c?.pts.length || c?.rings?.length || c?.saving || mk.drag);
  for (const b of $('maskCreateTools').querySelectorAll('button')) {
    b.disabled = started;
    b.setAttribute('aria-pressed', String((b.dataset.create === 'rings') === (c ? !!c.rings : ring.on)));
  }
  if (preparing) $('maskHint').replaceChildren(...hintSpans([mk.prepareMask === 'edit' ? ['', 'Grundform wählen'] : ['+', 'Neue Maske im Ordner'], ['Tab', 'Objektmodus']]));
  if (obj) $('maskHint').replaceChildren(...hintSpans(objKeys()));
  $('maskTools').hidden = !on || !!c;
  $('maskProps').hidden = !on || !!c;
  vp.classList.toggle('masking', on || obj);
  document.querySelectorAll('[data-mode-select]').forEach((s) => { s.value = on || preparing ? workspace(m, mk.prepareMask) : 'object'; });
  if (!on) { hooks.maskStudio?.(null, c, preparing); return; }
  $('maskBar').querySelector('[data-mode-select]').hidden = !!c;
  $('maskSelMode').hidden = !!c;
  $('maskSplit').hidden = !!c || mk.selMode !== 'e' || mk.tool !== 'edit';
  const f = folderById(c ? c.folder : m.folder);
  $('maskTitle').textContent = c ? `Neue Maske in „${f?.name || '?'}“` : m.name;
  $('maskDot').style.background = c ? 'transparent' : m.color;
  const preview = !c && freeMesh(m);
  $('maskMirror').checked = c ? c.mirror : preview ? mirrorVisible(m) : !!m.mirror;
  $('maskMirror').disabled = !!c?.saving || !!mk.joinPending || (!c && !preview && changingGeometry(mk));
  $('maskMirror').parentElement.title = preview ? 'Spiegelvorschau an '+mirrorFrame(m).axis : 'Spiegeln an X';
  $('editMirrorApply').hidden = !preview || !mirrorVisible(m);
  $('editMirrorApply').disabled = changingGeometry(mk) || !!mk.presetHidden || (preview && !presented(m));
  $('maskDone').disabled = !!c && (!draftReady(c) || !!c.saving);
  $('maskDone').title = c ? 'Enter' : 'Esc';
  $('maskCancelCreate').hidden = !c;
  $('maskCancelCreate').disabled = !!c?.saving;
  $('maskUndo').disabled = !!mk.joinPending || !!mk.modal || !!mk.drag || !!c || !(mk.history.get(m?.id) || []).length;
  const shown = c ? 'create' : mk.tool;
  document.querySelectorAll('#maskOpts .mopt').forEach((el) => { el.hidden = el.dataset.opts !== shown; });
  if (c) $('createTip').textContent = c.rings ? 'Zwei Ringe zeichnen, dann bestätigen' : 'Vier Punkte setzen, dann bestätigen';
  const visibleActions = hooks.maskStudio?.(m, c, preparing);
  $('maskHint').replaceChildren(...hintSpans(keysFor(c, visibleActions)));
  if (!m) return;
  const bad = m.faces.filter((x) => x.length !== 4).length;
  const lone = unpaired(m);
  const rows = [['Flächen', m.faces.length], ['Punkte', m.v.length], ['Keine Vierecke', bad, bad > 0], ['Spiegeln', m.mirror ? 'an' : 'aus']];
  if (m.mirror) rows.push(['Ohne Spiegelpartner', lone, lone > 0]);
  $('maskInfo').replaceChildren(...rows.flatMap(([k, v, warn]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = String(v); if (warn) dd.className = 'warn';
    return [dt, dd];
  }));
}

export function selectMask(id) {  // id = Edit Mode on that mask; null = back to Object Mode, the mask stays chosen
  if (mk.creating?.saving || (id && mk.joinPending)) return;
  if (id && id !== mk.sel && mk.sel && changingGeometry(mk)) {
    maskStatus('Laufende Bearbeitung zuerst bestätigen oder abbrechen.',true); return;
  }
  if (translating(mk.modal) || mk.modal?.kind === 'scale' || mk.modal?.kind === 'rotate') cancelModal();
  if (id) mk.prepareMask = null;
  const prev = mk.sel;
  mk.sel = id;
  if (!id) {
    const restore = mk.xray;
    mk.xray = mk.proportional = false;
    if (restore) applyShading();
  }
  if (id || prev) { mk.objSel = new Set([id || prev]); mk.active = id || prev; }
  rememberSymmetry(maskById(id));  // a later step that loses mirror partners is reported
  mk.pick = null;
  mk.hover = null;
  clearElements();
  mk.selPts?.clear();
  if (mk.modal) { mk.modal = null; controls.enabled = true; }
  for (const x of mk.list) mk.dirty.add(x.id);  // other masks show or hide their snap points
  if (id) cancelCreate();
  maskStatus('');
  if (id) ensureSurface();
  renderFolders();
  updateMaskBar();
}

export function startCreate(folderId) {
  if (mk.creating?.saving) return;
  if (!root) { showError('Noch kein Modell geladen'); return; }
  selectMask(null);
  if (!ensureSurface()) return;
  mk.creating = { folder: folderId, pts: [], mirror: false, rings: ring.on ? [] : null };
  for (const x of mk.list) mk.dirty.add(x.id);
  maskStatus('');
  updateMaskBar();
}
export function cancelCreate() {
  if (!mk.creating || mk.creating.saving) return;
  mk.creating = null;
  for (const x of mk.list) mk.dirty.add(x.id);
  drawCreation();
  updateMaskBar();
}

export function suggestMaskName(fid) {
  const f = folderById(fid);
  const taken = new Set(masksOf(fid).map((m) => m.name.toLowerCase()));
  for (let k = 1; ; k++) { const n = `${f ? f.name : (window.chiselT ? window.chiselT('Maske') : 'Maske')} ${k}`; if (!taken.has(n.toLowerCase())) return n; }
}
export function nextMaskColor() {
  return PALETTE.find((c) => !mk.list.some((m) => m.color.toUpperCase() === c.toUpperCase())) || PALETTE[mk.list.length % PALETTE.length];
}

function draftReady(c) {
  return c.rings ? c.rings.length === 2 : c.pts.length === 4;
}

export async function finishCreate() {
  const c = mk.creating;
  if (!c || c.saving || !draftReady(c)) return;
  c.saving = true;
  updateMaskBar();
  try {
    if (c.rings) await finishRingCreate(c);
    else await finishQuadCreate(c);
  } catch (err) {
    maskStatus(err.message, true);
  } finally {
    c.saving = false;
    updateMaskBar();
  }
}

async function finishQuadCreate(c) {
  const s = mk.surface;
  // of the three ways to join 4 points into a ring, the shortest one never crosses itself (no bow-tie, no
  // sliver); then turn it so the face looks at the camera: the person clicked the side they see
  const P = c.pts.map((q) => q.p.clone());
  const ring = (o) => o.reduce((sum, i, k) => sum + P[i].distanceTo(P[o[(k + 1) % 4]]), 0);
  let order = [[0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3]].sort((a, b) => ring(a) - ring(b))[0];
  const ctr = P.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(0.25);
  const tmpM = { v: P };
  if (faceNewell(tmpM, order).dot(camera.position.clone().sub(ctr)) < 0) order = order.slice().reverse();
  for (const q of c.pts) {  // corners placed on another mask's edge: give that mask the point first
    const sn = q.snap;
    if (!sn || !sn.edge) continue;
    const ed = nearestBorderEdge(sn.m, sn.p);
    if (!ed) { q.snap = null; continue; }
    const before = snapshot(sn.m);
    const idx = insertOnEdge(sn.m, ed.a, ed.b, sn.p.clone());
    pushHistory(sn.m, before);
    mk.dirty.add(sn.m.id);
    saveMask(sn.m);
    q.snap = { m: sn.m, i: idx, p: sn.m.v[idx].clone() };
    q.p = q.snap.p.clone();
    P[c.pts.indexOf(q)] = q.p.clone();
  }
  const pts = order.map((i) => P[i]);
  const snaps = order.map((i) => c.pts[i].snap || null);
  const mirror = c.mirror;
  const v = pts.map((p) => (mirror && Math.abs(p.x) < s.mid ? onMiddle(p) : p));
  const mir = v.map((_, i) => i);
  const faces = [[0, 1, 2, 3]];
  const sides = new Set(v.filter((p) => p.x !== 0).map((p) => Math.sign(p.x)));
  let note = '';
  if (mirror && sides.size === 1) {
    const map = v.map((p, i) => {
      if (p.x === 0) return i;
      const k = v.length;
      v.push(mirroredCorner(p, snaps[i]));
      mir.push(i);
      mir[i] = k;
      return k;
    });
    faces.push([map[3], map[2], map[1], map[0]]);
  } else if (mirror && sides.size > 1) note = 'Das Viereck liegt über der Mitte, darum ohne Spiegelbild angelegt.';
  const body = { folder: c.folder, name: suggestMaskName(c.folder), color: nextMaskColor(), mirror,
    verts: v.map(toBlender), faces, mir };
  const res = await api('/api/masks', { method: 'POST', body: JSON.stringify(body) });
  mk.creating = null;
  drawCreation();
  if (!maskById(res.id)) mk.list.push(fromServer(res));
  fold.collapsed.delete(c.folder);
  selectMask(res.id);
  maskStatus(note || res.blender_warning || `„${res.name}“ angelegt. Doppelklick in der Liste benennt um.`, !!res.blender_warning);
}
