// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, fmtNum, hooks, isTyping, ui } from '../core.js';
import { clearPart, pickPart, partHistory } from './sculptobject.js';
import { gl } from '../guides/state.js';
import { paint } from '../paint.js';
import { camera, fovScale, maskGroup, mk, renderer, root, vp } from '../scene.js';
import { maskStatus, selectMask, updateMaskBar } from './bar.js';
import { faceTriangles } from './draw.js';
import { screenOf } from './pick.js';
import { cancelObjModal, confirmObjModal, duplicateChosen, joinChosen, mirrorChosen, objModalKey, objModalMove, openFolderMenu,
  startObjTransform, undoObj } from './objxform.js';
import { deleteMasks, markRows } from './rows.js';
import { maskById } from './state.js';
import { surfaceHit } from './surface.js';
import { editTarget } from './workmode.js';
import { awaitMaskSaves } from './save.js';

// ---- Object Mode for masks, like Blender: outside editing, masks are chosen as a whole. A click on a mask in the
// 3D view (or its row) chooses it, Shift or Ctrl+click adds / removes one, A all, Alt+A none, X deletes them,
// Tab edits the active one (Edit Mode = the points of ONE mask, mk.sel), Tab again comes back here.
function canChooseMask() {
  return ui.mode === 'full' && (!!root || mk.list.some(m => m.grouped && m.space)) && !paint.on && !ui.placing && !mk.creating && !mk.sel && !gl.on && maskGroup.visible;
}
// The empty editor holds only a creation choice. The folder's + starts a real draft.
export function preparingMask() {
  return ui.mode === 'full' && !!mk.prepareMask && !mk.sel && !mk.creating && !paint.on && !gl.on;
}
export function objectMode() { return !mk.rigging && !mk.sculpting && canChooseMask() && !preparingMask(); }
export const chosen = () => [...mk.objSel].map(maskById).filter(Boolean);

export function setObjSel(ids, active = ids[ids.length - 1] ?? null) {
  if (preparingMask() && maskById(active)) { selectMask(active); return; }
  clearPart();
  mk.objSel = new Set(ids);
  mk.active = active != null && mk.objSel.has(active) ? active : null;
  for (const m of mk.list) mk.dirty.add(m.id);
  markRows();
  updateMaskBar();
}

// Blender's Shift+click: an unchosen mask is added and made active, the active one is taken out, another chosen
// one becomes the active one
export function toggleObj(id) {
  const s = new Set(mk.objSel);
  let active = id;
  if (!s.has(id)) s.add(id);
  else if (mk.active === id) { s.delete(id); active = [...s].pop() ?? null; }
  setObjSel([...s], active);
}

export function editActive(requested) {
  if(mk.nativePart && requested!=='retopo'){
    hooks.editNativePart?.(mk.nativePart.info.object);
    return;
  }
  const active = mk.sel ?? mk.active ?? (mk.objSel.size === 1 ? [...mk.objSel][0] : null);
  const {mode,id} = editTarget(mk.list, active, requested);
  if (id != null) {
    if (id !== mk.sel) selectMask(id);
    return;
  }
  mk.prepareMask = mode;
  if (mk.sel != null) selectMask(null);
  else updateMaskBar();
}

function inTri(x, y, a, b, c) {  // barycentric weights of (x, y) in the screen triangle, or null
  const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(d) < 1e-9) return null;
  const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
  const v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
  const w = 1 - u - v;
  return u >= 0 && v >= 0 && w >= 0 ? [u, v, w] : null;
}

// the mask whose drawn face is under the cursor, nearest to the camera, and not behind the model
export function pickMask(e) {
  let best = null;
  let bestD = Infinity;
  for (const m of mk.list) {
    const view = mk.views.get(m.id);
    const P = view?.userData.vpos;
    if (!view || !view.visible || !P) continue;
    const S = P.map(screenOf);
    const mesh = view.userData.evaluated || m;
    for (const f of mesh.faces) for (const [a, b, c] of faceTriangles(mesh, f)) {
      if (S[a][2] > 1 || S[b][2] > 1 || S[c][2] > 1) continue;
      const w = inTri(e.clientX, e.clientY, S[a], S[b], S[c]);
      if (!w) continue;
      const q = P[a].clone().multiplyScalar(w[0]).addScaledVector(P[b], w[1]).addScaledVector(P[c], w[2]);
      const dist = camera.position.distanceTo(q);
      if (dist < bestD) { bestD = dist; best = m; }
    }
  }
  if (!best) return null;
  const hit = surfaceHit(e);  // the model in front of the mask (its back side seen through the form)
  const dh = camera.position.distanceTo(hit?.p || camera.position);
  if (hit && bestD > dh + dh * 0.03 * fovScale() + 0.005) return null;
  return best;
}

let down = null;
vp.addEventListener('pointerdown', (e) => {
  if (mk.objModal?.waitGizmo && e.target===renderer.domElement && e.button===0) cancelObjModal();
  if (mk.objModal && e.target === renderer.domElement) {  // G / R / S running: left click keeps it, right click puts it back
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.button === 2) { cancelObjModal(); eatMenu = true; } else if (e.button === 0) confirmObjModal();
    down = null;
    return;
  }
  down = e.button === 0 && e.target === renderer.domElement && objectMode() ? [e.clientX, e.clientY] : null;
}, true);
let eatMenu = false;
(hooks.webglPause ||= []).push(() => { down = null; eatMenu = false; cancelObjModal(); });
vp.addEventListener('contextmenu', (e) => { if (eatMenu) { eatMenu = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
window.addEventListener('pointermove', (e) => {
  const md=mk.objModal;
  if (!md || md.waitGizmo || md.xyz || md.entry || md.invalidField) return;
  if (!md.fromDrag && (e.target!==renderer.domElement || $('editQuick').contains(document.activeElement))) return;
  mk.mouse = { clientX: e.clientX, clientY: e.clientY };
  objModalMove(e);
});
window.addEventListener('pointerup', (e) => {  // a click (not a drag: dragging turns the view as before)
  if (mk.objModal?.fromDrag) { confirmObjModal(); return; }  // a gizmo drag ends where it is let go
  const d = down;
  down = null;
  if (!d || !objectMode() || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 4) return;
  const m = pickMask(e);
  const add = e.shiftKey || e.ctrlKey || e.metaKey;
  if (mk.partSaving) return;
  if (!m) {
    if (!add) {
      setObjSel([]);
      pickPart(e,updateMaskBar);
    }
    return;
  }
  if (add) toggleObj(m.id); else setObjSel([m.id], m.id);
});
vp.addEventListener('dblclick', (e) => {  // a double click on a mask edits it straight away
  if (e.target !== renderer.domElement || !objectMode()) return;
  const m = pickMask(e);
  if (m) selectMask(m.id);
});

window.addEventListener('keydown', (e) => {
  if (isTyping(e.target)) return;
  if (preparingMask() && (e.key === 'Tab' || e.key === 'Escape') && !e.ctrlKey && !e.altKey) {
    e.preventDefault(); e.stopImmediatePropagation();
    mk.prepareMask = false; updateMaskBar(); return;
  }
  if (!objectMode()) return;
  const k = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  if (mk.objModal) { e.preventDefault(); e.stopImmediatePropagation(); objModalKey(e); return; }
  if (e.key === 'Tab' && !ctrl && !e.altKey) {  // the edit keys (keys.js) must not see this Tab and leave again
    e.preventDefault();
    e.stopImmediatePropagation();
    editActive();
    return;
  }
  if (e.target.closest?.('.side, #objectParts')) return;  // the layer list has its own keys
  if (e.altKey && e.code === 'KeyA') { e.preventDefault(); setObjSel([]); return; }
  if (mk.partSaving) return;
  if (ctrl && (k==='y' || (k==='z' && e.shiftKey)) && mk.partRedo.length) {
    e.preventDefault(); partHistory(true,updateMaskBar); return;
  }
  if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); undoObj(); return; }
  if (ctrl && k === 'j') { e.preventDefault(); joinChosen(); return; }
  if (ctrl && k === 'm') { e.preventDefault(); mirrorChosen(); return; }
  if (e.shiftKey && !ctrl && !e.altKey && k === 'd') { e.preventDefault(); duplicateChosen(); return; }
  if (ctrl || e.altKey) return;
  if (k === 'a') { e.preventDefault(); setObjSel(mk.list.filter((m) => mk.views.get(m.id)?.visible).map((m) => m.id), mk.active); return; }
  if ((k === 'x' || e.key === 'Delete') && mk.objSel.size && !gl.sel) { e.preventDefault(); deleteMasks(chosen()); return; }
  if ((!mk.objSel.size && !(mk.nativePart && (k==='g' || k==='s'))) || gl.sel) return;
  const act = { g: () => startObjTransform('grab'), r: () => startObjTransform('rotate'), s: () => startObjTransform('scale'), m: openFolderMenu }[k];
  if (act) { e.preventDefault(); act(); }
});

// ---- the head bar and tool strip of Object Mode
export function updateObjBar(on) {
  $('maskObjBar').hidden = !on;
  const preparing = on && preparingMask();
  $('maskObjTools').hidden = !on || preparing;
  if (!on || preparing) clearPart();
  if (!on) { $('maskFolderMenu').hidden = true; return; }
  const ms = chosen();
  const active = maskById(mk.active) || ms[0];
  $('objBarDot').style.background = active ? active.color : 'transparent';
  $('objBarTitle').textContent = !ms.length ? 'Keine Maske gewählt' : ms.length === 1 ? ms[0].name : `${ms.length} Masken`;
  $('objBarTip').textContent = preparing ? 'Zum Starten im Ordner auf + klicken' : ms.length ? '' : 'Klick auf eine Maske wählt sie';
  $('maskObjBar').classList.toggle('sculpt-part',!!mk.nativePart);
  if (mk.nativePart) {
    $('objBarTitle').textContent = mk.nativePart.info.object;
    $('objBarDot').style.background = '#ff923f';
    $('objBarTip').textContent = 'Sculpt';
  }
  $('objFolder').disabled = !ms.length;
  $('objJoin').disabled = !!mk.joinPending || ms.length < 2;
  $('objJoin').title = active && ms.length > 1 ? `Mit „${active.name}“ verbinden` : 'Mindestens zwei Masken wählen';
  const run = mk.objModal?.kind;
  document.querySelectorAll('#maskObjTools .mtool').forEach((b) => {
    const o = b.dataset.obj;
    b.setAttribute('aria-pressed', String(run ? o === run : o === (mk.moveTool ? 'grab' : 'select')));
    b.disabled = mk.nativePart ? !['select','grab','scale'].includes(o) : o !== 'select' && o !== 'grab' && !ms.length;
  });
}
$('objFolder').addEventListener('click', openFolderMenu);
$('objJoin').addEventListener('click', joinChosen);
document.querySelectorAll('#maskObjTools .mtool').forEach((b) => b.addEventListener('click', () => {
  if (mk.partSaving) return;
  const a = b.dataset.obj;
  if (mk.objModal) {
    if (mk.objModal.fromDrag || a==='dup' || a==='mirror') return;
    cancelObjModal();
  }
  if (a === 'select' || a === 'grab') {  // tools, like Blender's toolbar: Move shows the arrows on the chosen masks
    mk.moveTool = a === 'grab';
    maskStatus(mk.moveTool ? 'Verschieben: am Pfeil ziehen = entlang der Achse, am Kreis = frei. Klick wählt weiter aus.' : '');
    updateObjBar(true);
    // Offer numeric input immediately with a selection. Keep the Move arrows
    // usable and don't translate the part on the way from the shelf to the row.
    if (mk.moveTool && (mk.objSel.size || mk.nativePart)) {
      startObjTransform('grab');
      if (mk.objModal) mk.objModal.waitGizmo=true;
    }
  } else if (a === 'rotate' || a === 'scale') {  // the action starts where the mouse is next
    const r = renderer.domElement.getBoundingClientRect();
    if (mk.mouse.clientX < r.left || mk.mouse.clientX > r.right) mk.mouse = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    startObjTransform(a);
  } else if (a === 'dup') duplicateChosen();
  else if (a === 'mirror') mirrorChosen();
}));

// ---- the card for the chosen masks
export function updateObjCard() {
  const card = $('maskObjCard');
  const ms = objectMode() ? chosen() : [];
  card.hidden = !ms.length;
  if (!ms.length) return;
  const active = maskById(mk.active);
  $('objInfo').textContent = ms.length === 1 ? `„${ms[0].name}“ gewählt` : `${ms.length} Masken gewählt`
    + (active ? `, aktiv: „${active.name}“` : '');
  $('objEdit').disabled = !(active || ms.length === 1);
}
$('objEdit').addEventListener('click', () => editActive());
$('objDelete').addEventListener('click', () => deleteMasks(chosen()));
$('objMesh').addEventListener('click', async () => {  // one welded net from all chosen masks (server tool mask_densify)
  const ms = chosen();
  if (!ms.length) return;
  const mm = parseFloat($('objEdge').value);
  $('objMesh').disabled = true;
  maskStatus('Netz wird in Blender erzeugt …');
  try {
    await awaitMaskSaves(ms.map((m) => m.id));
    const r = await api('/api/masks/densify', { method: 'POST', body: JSON.stringify({ masks: ms.map((m) => m.id), ...(mm > 0 ? { edge_mm: mm } : {}) }) });
    const open = ms.length > 1 && r.not_snapped_points
      ? ` ${r.not_snapped_points} Randpunkte liegen dicht an einer Nachbarmaske, sind aber nicht eingerastet.` : '';
    maskStatus(`„${r.object}“ in Blender (Sammlung „Chisel Netze“): ${fmtNum(r.faces)} Flächen aus ${ms.length} Maske${ms.length > 1 ? 'n' : ''}.${open}`);
  } catch (err) { maskStatus(err.message, true); }
  $('objMesh').disabled = false;
});
