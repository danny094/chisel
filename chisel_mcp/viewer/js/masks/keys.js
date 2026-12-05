// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the keyboard, laid out like Blender so nobody has to search. The full list is in the README ("Tastenkürzel").
import { editableSelection, previewOn } from './modview.js';
import { AXES, snapView } from '../gizmo.js';
import { frame, mk } from '../scene.js';
import { cancelCreate, finishCreate, maskStatus, selectMask, setSelMode, updateMaskBar } from './bar.js';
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
import { clearSel, connectSelected, deleteSelected, frameSelection, mergeSelected, modalKey, selectAll, selectLinked,
  startBox, startCircle, startExtrudeSel, startGrab, startScale } from './select.js';
import { selectionFor } from './selection.js';
import { setTool } from './tools.js';

const axis = (key) => AXES.find((a) => a.key === key).dir;
const VIEWS = { Numpad1: ['-y', 'y'], Numpad3: ['x', '-x'], Numpad7: ['z', '-z'] };  // [plain, with Ctrl]

function allMasks() { for (const m of mk.list) mk.dirty.add(m.id); }

// where keys are typing: text fields, not a ticked box or a button that merely has the focus after a click
const TYPING = 'textarea, select, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="button"])';
// Ctrl+B is bevel here, never the browser's bookmarks (Firefox, Edge): caught first, wherever the focus is
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'KeyB') e.preventDefault();  // Shift too: the bookmarks bar
}, { capture: true });

window.addEventListener('keydown', (e) => {
  if (e.target.closest?.(TYPING)) return;
  const draftMirror = mk.creating && e.target.id === 'maskMirror';
  if (e.target.closest?.('input') && (e.key === ' ' || (e.key === 'Enter' && !draftMirror))) return;
  if (e.key === 'Enter' && e.target.id === 'maskCancelCreate') return;  // native button activation
  if (e.target.closest?.('.side') && ['Delete', 'Enter', ' ', 'F2', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;  // the layer list has its own keys
  if ((mk.modal?.kind === 'bevel' || mk.modal?.kind === 'inset') && modalKey(e)) { e.preventDefault(); return; }  // digits are the width, not a view
  const ctrl = e.ctrlKey || e.metaKey;
  // views work everywhere (numpad like Blender; the top row digits 1 2 3 pick point / edge / face)
  if (VIEWS[e.code]) { e.preventDefault(); snapView(axis(VIEWS[e.code][ctrl ? 1 : 0])); return; }
  if (e.key === 'Home') { e.preventDefault(); frame(true); return; }
  if (!maskActive()) return;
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
  if (previewOn(m) && !mk.creating) {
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
    mk.xray = !mk.xray;
    allMasks();
    maskStatus(mk.xray ? 'Röntgen an: Punkte hinter der Form sind sichtbar und greifbar.' : 'Röntgen aus.');
    return;
  }
  if (ctrl || e.altKey) return;
  if (/^Digit[1-3]$/.test(e.code)) { setSelMode('vef'[Number(e.code.slice(5)) - 1]); return; }  // like Blender: point / edge / face
  if (e.key === 'Delete' || k === 'x') { e.preventDefault(); deleteSelected(pickVertex(mk.mouse, m)); return; }
  const act = {
    g: startGrab, s: startScale, e: startExtrudeSel, i: startInset, m: mergeSelected, j: connectSelected,
    a: () => selectAll('all'), b: startBox, c: startCircle,
    l: () => { const i = pickVertex(mk.mouse, m); const ed = i < 0 ? pickEdge(mk.mouse, m) : null; if (i >= 0 || ed) selectLinked(i >= 0 ? i : ed.a, e.shiftKey); else maskStatus('L: mit der Maus auf ein Stück der Maske zeigen.'); },
    k: () => setTool('knife'),
    f: () => { const ed = pickEdge(mk.mouse, m); if (ed && ed.border) fillHoleAt(m, ed.a, ed.b); else maskStatus('F: mit der Maus auf den Rand eines Lochs zeigen.', true); },
    h: () => { mk.isolate = true; applyMaskVisibility(); maskStatus('Nur diese Maske sichtbar. Alt+H zeigt alle wieder.'); },
  }[k];
  if (act) { e.preventDefault(); act(); updateMaskBar(); }
});
