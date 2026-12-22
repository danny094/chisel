// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the keyboard, laid out like Blender so nobody has to search. The full list is in the README ("Tastenkürzel").
import { editableMeasure, enterNumber } from './measureinput.js';
import { isTyping } from '../core.js';
import { editableSelection, previewInput } from './modview.js';
import { AXES, snapView } from '../gizmo.js';
import { applyShading, frame, mk, root } from '../scene.js';
import { cancelCreate, finishCreate, maskStatus, selectMask, setSelMode, updateMaskBar } from './bar.js';
import { mirrorVisible, showMirror } from './editmirror.js';
import { freeMesh } from './workmode.js';
import { runBoundary } from './boundarycommand.js';
import { fillHoleAt } from './fill.js';
import { finishKnife, knifePreview } from './knife.js';
import { startBevel } from './bevelmodal.js';
import { startInset } from './insetmodal.js';
import { startLoopCut } from './loopcut.js';
import { maskActive } from './input.js';
import { pickEdge, pickVertex } from './pick.js';
import { redoMask, undoMask } from './save.js';
import { applyMaskVisibility, drawCreation } from './snap.js';
import { maskById } from './state.js';
import { clearSel, connectSelected, deleteSelected, frameSelection, mergeSelected, modalKey, modalMove, selectAll, selectLinked,
  startBox, startCircle, startExtrudeSel, startGrab, startScale, startRotate } from './select.js';
import { selectionFor } from './selection.js';
import { setTool } from './tools.js';

const axis = (key) => AXES.find((a) => a.key === key).dir;
const VIEWS = { Numpad1: ['-y', 'y'], Numpad3: ['x', '-x'], Numpad7: ['z', '-z'] };  // [plain, with Ctrl]

function toggleXray() {
  if (!mk.sel || mk.drag || mk.modal || mk.creating) return;
  mk.xray = !mk.xray;
  if (root) applyShading();
  mk.hover = mk.pathPreview = null;
  mk.visDirty = true;
  for (const m of mk.list) mk.dirty.add(m.id);
  updateMaskBar();
  maskStatus(mk.xray ? 'Röntgen an: Auch verdeckte Punkte, Kanten und Flächen sind wählbar. Flächen am Mittelpunkt wählen.' : 'Röntgen aus.');
}
function toggleInfluence() {
  if (!mk.sel || mk.drag || mk.modal || mk.creating || previewInput(maskById(mk.sel))) return;
  mk.proportional = !mk.proportional;
  updateMaskBar();
}
document.getElementById('editXray').addEventListener('click',toggleXray);
document.getElementById('editInfluence').addEventListener('click',toggleInfluence);

// where keys are typing: text fields, not a ticked box or a button that merely has the focus after a click
// Ctrl+B is bevel here, never the browser's bookmarks (Firefox, Edge): caught first, wherever the focus is
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyB') e.preventDefault();  // Shift too: the bookmarks bar
}, { capture: true });

window.addEventListener('keydown', (e) => {
  if (mk.rigging || mk.objModal || isTyping(e.target)) return;
  const draftMirror = mk.creating && e.target.id === 'maskMirror';
  if (e.target.closest?.('input') && (e.key === ' ' || (e.key === 'Enter' && !draftMirror))) return;
  if (e.key === 'Enter' && e.target.id === 'maskCancelCreate') return;  // native button activation
  if (e.target.closest?.('.side') && ['Delete', 'Enter', ' ', 'F2', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;  // the layer list has its own keys
  if (mk.modal?.kind==='bridge' && /^Numpad[245689]$/.test(e.code)) return;  // viewkeys owns orbit, no numeric field
  if (mk.modal?.invalidField && e.key !== 'Escape') { e.preventDefault(); return; }
  if (mk.modal?.kind==='loopcut' && e.code?.startsWith('Numpad') && modalKey(e)) { e.preventDefault(); return; }
  if ((mk.modal?.kind === 'bevel' || mk.modal?.kind === 'inset') && modalKey(e)) { e.preventDefault(); return; }  // digits are the width, not a view
  const ctrl = e.ctrlKey || e.metaKey;
  // views work everywhere (numpad like Blender; the top row digits 1 2 3 pick point / edge / face)
  if (mk.modal && enterNumber(mk.modal,e)) {
    e.preventDefault();
    modalMove(mk.mouse);
    return;
  }
  if ((mk.modal?.kind==='rotate' || editableMeasure(mk.modal)) && e.code?.startsWith('Numpad') && !ctrl && !e.altKey) {
    // Don't fall through to frame/view shortcuts when numeric input is
    // unavailable (for example, a protected selection).
    e.preventDefault();
    if (e.code==='NumpadEnter') modalKey({key:'Enter'});
    return;
  }
  if (VIEWS[e.code]) { e.preventDefault(); snapView(axis(VIEWS[e.code][ctrl ? 1 : 0])); return; }
  if (e.key === 'Home') { e.preventDefault(); frame(true); return; }
  if (!maskActive() || mk.joinPending) return;
  if (e.code === 'NumpadDecimal') { e.preventDefault(); frameSelection(); return; }
  if (modalKey(e)) { e.preventDefault(); return; }
  const k = e.key.toLowerCase();
  const m = maskById(mk.sel);
  if (m) selectionFor(m);

  if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redoMask(); return; }
  if (ctrl && k === 'z') { e.preventDefault(); undoMask(); return; }
  if (mk.creating) {
    if (mk.creating.saving) return;
    const parts = mk.creating.rings || mk.creating.pts;
    if (e.key === 'Backspace' && parts.length) { e.preventDefault(); parts.pop(); drawCreation(); updateMaskBar(); }
    if (e.key === 'Enter') { e.preventDefault(); finishCreate(); }
    if (e.key === 'Escape') cancelCreate();
    return;
  }
  if (k === 'f' && !ctrl && !e.altKey && freeMesh(m)) {
    e.preventDefault();
    if (!e.repeat) { runBoundary(); updateMaskBar(); }
    return;
  }
  if (previewInput(m) && !mk.creating) {
    if (((k === 'g' || k === 's') && !editableSelection(m)) ||
        (ctrl && (k === 'i' || (k === 'b' && e.shiftKey))) ||
        ['x','delete','e','i','j','m','k','f','a','b','c','l','r'].includes(k) &&
        !(ctrl && k === 'b') && !(e.altKey && k === 'a')) {
      e.preventDefault(); maskStatus('Für dieses Werkzeug den Bevel anwenden oder das Vorschauauge schließen.'); return;
    }
  }
  if (ctrl && k === 'r') { e.preventDefault(); startLoopCut(); return; }  // Blender's loop cut; never reloads the page here
  if (ctrl && k === 'b') { e.preventDefault(); startBevel(e.shiftKey); return; }  // bevel modifier; with Shift on the form
  if (ctrl && k === 'i') { e.preventDefault(); selectAll('invert'); return; }
  if (e.key === 'Enter' && mk.knife) { e.preventDefault(); finishKnife(); return; }
  if (e.key === 'Escape') {
    if (mk.knife) { mk.knife = null; knifePreview(); updateMaskBar(); maskStatus('Schnitt abgebrochen.'); }
    else if (mirrorVisible(m)) { showMirror(m,false); mk.dirty.add(m.id); updateMaskBar(); }
    else if (mk.tool !== 'edit' || mk.moveTool) setTool('edit');
    else if (mk.pick != null) { mk.pick = null; mk.dirty.add(mk.sel); updateMaskBar(); }
    else selectMask(null);
    return;
  }
  if (e.key === 'Tab') { e.preventDefault(); selectMask(null); return; }  // leave editing (Blender: back to Object Mode)
  if (e.altKey && e.code === 'KeyA') { e.preventDefault(); clearSel(); updateMaskBar(); return; }
  if (e.altKey && e.code === 'KeyH') { e.preventDefault(); mk.isolate = false; applyMaskVisibility(); maskStatus('Alle Masken wieder sichtbar.'); return; }
  if (e.altKey && e.code === 'KeyZ') {
    e.preventDefault();
    toggleXray();
    return;
  }
  if (ctrl || e.altKey) return;
  if (k==='r' && freeMesh(m) && !e.shiftKey) {
    e.preventDefault();
    if (!e.repeat && !mk.drag && !mk.knife && !mk.modPreview && mk.tool==='edit') startRotate();
    return;
  }
  if (k === 'o' && !e.shiftKey) {
    e.preventDefault();
    if (!e.repeat) toggleInfluence();
    return;
  }
  if (/^Digit[1-3]$/.test(e.code)) { setSelMode('vef'[Number(e.code.slice(5)) - 1]); return; }  // like Blender: point / edge / face
  if (e.key === 'Delete' || k === 'x') { e.preventDefault(); deleteSelected(pickVertex(mk.mouse, m)); return; }
  const act = {
    g: startGrab, s: startScale, e: startExtrudeSel, i: startInset, m: mergeSelected, j: connectSelected,
    a: () => selectAll('all'), b: startBox, c: startCircle,
    l: () => { const i = pickVertex(mk.mouse, m); const ed = i < 0 ? pickEdge(mk.mouse, m) : null; if (i >= 0 || ed) selectLinked(i >= 0 ? i : ed.a, e.shiftKey); else maskStatus('L: mit der Maus auf ein Stück der Maske zeigen.'); },
    k: () => setTool('knife'),
    f: () => {
      const ed = pickEdge(mk.mouse, m);
      if (ed && ed.border) fillHoleAt(m, ed.a, ed.b);
      else maskStatus('F: mit der Maus auf den Rand eines Lochs zeigen.', true);
    },
    h: () => { mk.isolate = true; applyMaskVisibility(); maskStatus('Nur diese Maske sichtbar. Alt+H zeigt alle wieder.'); },
  }[k];
  if (act) { e.preventDefault(); act(); updateMaskBar(); }
});
