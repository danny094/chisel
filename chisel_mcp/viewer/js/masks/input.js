// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { showMirror } from './editmirror.js';
import { applyMirror } from './mirrorcommit.js';
import { previewInput } from './modview.js';
import { previewClick, previewHover } from './modinput.js';
import { rulePosition } from './formrules.js';
import { planeHit } from './select.js';
import { planeOf, rayOnPlane } from './rigid.js';
import { $, hooks, ui } from '../core.js';
import { closeCtx, renderFolders } from '../folders.js';
import { snap } from '../gizmo.js';
import { cancelCreate, finishCreate, maskStatus, selectMask, updateMaskBar } from './bar.js';
import { autoPair, dragExtrude, insertOnEdge, moveVertex, pushHistory, restore, snapOwnOrOther, snapshot, startExtrude } from './edit.js';
import { freeMesh } from './workmode.js';
import { fillHoleAt } from './fill.js';
import { edgePoint } from './draw.js';
import { finishKnife, knifeNode, knifePreview } from './knife.js';
import { toggleBevelEdge } from './bevelmodal.js';
import { overPreview, pickEdge, pickFace, pickVertex, screenOf } from './pick.js';
import { relax, relaxAt, relaxCursor, relaxStart } from './relax.js';
import { finishStroke, ring, strokePreview } from './rings.js';
import { clearSel, extrudeToCursor, modalDown, modalMove, modalUp, cancelModal, selectEdge, selectFace, selectLoop, selectPoint, startGrab, updateSelection } from './select.js';
import { pathGesture, pathTo, selectionFor, setElements } from './selection.js';
import { refreshSelection } from './selview.js';
import { saveMask, undoMask } from './save.js';
import { drawCreation, dropSnaps, extrudeSnaps, snapMark, snapTarget } from './snap.js';
import { ekey, maskById } from './state.js';
import { surfaceHit } from './surface.js';
import { paint } from '../paint.js';
import { controls, maskGroup, mk, renderer, root, vp } from '../scene.js';

// ---- mouse: a capture listener on the viewport runs before the orbit controls and takes the gesture over
export function maskActive() { return ui.mode === 'full' && (!!root || !!maskById(mk.sel)?.space) && !paint.on && (!!mk.creating || !!maskById(mk.sel)); }

function elementAt(e, m) {
  if (mk.selMode === 'e') {
    const edge = pickEdge(e, m);
    return edge ? ekey(edge.a, edge.b) : null;
  }
  const id = mk.selMode === 'f' ? pickFace(e, m) : pickVertex(e, m);
  return id < 0 ? null : id;
}

function updatePathPreview(e, m) {
  // Pointer move supplies fresh coordinates. Key events also update a stationary cursor.
  const active = m && !previewInput(m) && maskActive() && !mk.modal && !mk.drag && !ring.on && mk.tool === 'edit';
  const hitCanvas = active && document.elementFromPoint(mk.mouse.clientX, mk.mouse.clientY) === renderer.domElement;
  const candidate = hitCanvas && pathGesture(e) ? elementAt(mk.mouse, m) : null;
  const ids = candidate == null ? null : pathTo(m, candidate);
  const previous = mk.pathPreview;
  if (!previous && !ids) return;
  if (previous?.mask === m && ids && ids.length === previous.ids.length && ids.every((id, i) => id === previous.ids[i])) return;
  mk.pathPreview = ids ? { mask: m, ids } : null;
  if (m) refreshSelection(m);
}
for (const event of ['keydown', 'keyup']) window.addEventListener(event, e => {
  if (e.key === 'Control' && ['grab','extrude'].includes(mk.modal?.kind)) {
    mk.mouse.ctrlKey = e.ctrlKey;
    modalMove(mk.mouse);
    return;
  }
  if (['Control', 'Meta', 'Shift', 'Alt'].includes(e.key)) updatePathPreview(e, maskById(mk.sel));
});
function clearPreview() {
  if (!mk.pathPreview) return;
  mk.pathPreview = null;
  const m = maskById(mk.sel);
  if (m) refreshSelection(m);
}
window.addEventListener('blur', clearPreview);
renderer.domElement.addEventListener('pointerleave', clearPreview);
vp.addEventListener('pointerdown', (e) => {
  if (e.target !== renderer.domElement) return;
  const active = maskActive();
  // OrbitControls starts on canvas pointerdown, even on a selection miss. Keep
  // the primary mouse gesture in Edit, including empty space and preview misses.
  // Other capture listeners on vp (origin, tools, radial dismissal) still run.
  if (e.button === 0 && e.pointerType !== 'touch' && !paint.on && !ui.placing &&
      (active || mk.prepareMask) && document.body.classList.contains('edit-studio')) e.stopPropagation();
  if (!active || mk.joinPending) return;
  closeCtx();
  mk.mouse = { clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey };
  if (mk.modal?.kind==='bridge' && e.button===1) return;  // OrbitControls owns middle drag
  if (mk.modal) {  // a running action (G, S, E, B, C): left button confirms or works, right button cancels
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.button === 2) { cancelModal(); mk.eatMenu = true; }
    else if (e.button === 0) {
      if (mk.modal.kind === 'box') {
        try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
      }
      if (mk.modal.excludeMode) toggleBevelEdge(mk.modal,pickEdge(e,mk.modal.m));
      else modalDown(e);
    }
    return;
  }
  const preview = !mk.creating && maskById(mk.sel);
  if (previewInput(preview) && (e.button === 0 || (e.button === 2 && (e.ctrlKey || e.metaKey)))) {
    if (previewClick(e,preview) !== false) { e.preventDefault(); e.stopImmediatePropagation(); }
    return;
  }
  if (e.button === 2 && (e.ctrlKey || e.metaKey) && mk.tool === 'edit' && !mk.creating && maskById(mk.sel)) {
    // Ctrl+right click, as in Blender: the selected border edge grows up to the click
    e.preventDefault();
    e.stopImmediatePropagation();
    mk.eatMenu = true;
    extrudeToCursor(e);
    return;
  }
  if (e.button !== 0) return;
  if (mk.creating?.saving) return;
  const base = { x: e.clientX, y: e.clientY };
  if (ring.on) {  // ring mode: the left button draws a stroke across a limb (middle mouse still turns the view)
    controls.enabled = false;
    try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* lost */ }
    mk.drag = { kind: 'ring', ...base };
    return;
  }
  if (mk.creating) {  // a point already set can be dragged; elsewhere a click sets one
    const k = mk.creating.pts.findIndex((q) => { const [x, y, z] = screenOf(q.p); return z <= 1 && Math.hypot(x - e.clientX, y - e.clientY) < 12; });
    if (k >= 0) {
      controls.enabled = false;
      try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* lost */ }
      mk.drag = { kind: 'cpoint', k, original: mk.creating.pts[k], ...base };
    } else mk.drag = { kind: 'click', ...base };
    return;
  }
  const m = maskById(mk.sel);
  const take = () => { controls.enabled = false; try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* lost */ } };
  const tool = mk.tool;
  selectionFor(m);
  if (tool === 'edit' && pathGesture(e)) {
    take();
    mk.drag = { kind: 'path', m, mode: mk.selMode, ...base };
    return;
  }
  clearPreview();
  if (e.altKey && tool !== 'fill') {  // Alt+click: the edge loop (Shift+Alt adds it)
    const ed = pickEdge(e, m);
    mk.drag = { kind: 'none', ...base };
    if (ed) { take(); selectLoop(ed, e.shiftKey); } else maskStatus('Alt+Klick auf eine Kante wählt ihre Kantenschleife.');
    return;
  }
  if (tool === 'fill') {  // fill the hole whose border is under the cursor
    const ed = pickEdge(e, m);
    if (!freeMesh(m) && ed && ed.border) { take(); mk.drag = { kind: 'none', ...base }; fillHoleAt(m, ed.a, ed.b); return; }
    if (tool === 'fill') { maskStatus('Auf den Rand eines Lochs klicken (eine Kante ohne Nachbarfläche).'); mk.drag = { kind: 'none', ...base }; return; }
  }
  const add = e.shiftKey;  // Ctrl/Cmd+click was handled by pathGesture above.
  if (add || tool === 'relax') {  // smoothing brush; with Shift a plain click on a point, edge or face adds it
    take();
    mk.drag = { kind: 'relax', m, ...base, before: snapshot(m), st: relaxStart(m), go: !add,
      pt: add && mk.selMode === 'v' ? pickVertex(e, m) : -1,
      ed: add && mk.selMode === 'e' ? pickEdge(e, m) : null,
      fi: add && mk.selMode === 'f' ? pickFace(e, m) : -1 };
    if (mk.drag.go) relaxAt(mk.drag.st, m, e.clientX, e.clientY);
    return;
  }
  if (tool === 'knife') {  // knife: every click adds a point of the line, a drag adds a straight piece
    take();
    const priorNodes = mk.knife?.nodes.length;
    if (!mk.knife) { mk.knife = { nodes: [] }; mk.pick = null; }
    const n = knifeNode(e, m);
    if (n) mk.knife.nodes.push(n);
    knifePreview();
    updateMaskBar();
    mk.drag = { kind: 'knife', ...base, lx: e.clientX, ly: e.clientY, priorNodes };
    return;
  }
  if (mk.selMode === 'e' || mk.selMode === 'f') {
    const ed = mk.selMode === 'e' ? pickEdge(e, m) : null;
    const fi = mk.selMode === 'f' ? pickFace(e, m) : -1;
    if (ed || fi >= 0) { take(); mk.drag = { kind: 'part', m, ed, fi, ...base }; } else mk.drag = { kind: 'empty', ...base };
    return;
  }
  const i = pickVertex(e, m);
  if (i >= 0 && mk.selPts.has(i) && mk.selPts.size > 1) {
    take();
    startGrab(true);
    if (mk.modal?.kind === 'grab') mk.modal.clickedPoint = i;
    return;
  }  // drag the whole selection
  if (i >= 0) { take(); mk.drag = { kind: 'vertex', m, i, ...base, moved: false, before: snapshot(m) }; return; }
  const ed = pickEdge(e, m);
  if (ed) { take(); mk.drag = { kind: 'edge', m, ed, ...base, before: snapshot(m), ex: null, start: surfaceHit(e)?.p || ed.p }; return; }
  mk.drag = { kind: 'empty', ...base };
}, true);

export let maskMove = null;
(hooks.webglPause ||= []).push(() => {
  maskMove = null;
  cancelModal();
  const d = mk.drag;
  mk.drag = null;
  if (d?.before) { restore(d.m, d.before); mk.dirty.add(d.m.id); }
  if (d?.kind === 'ring') strokePreview(null);
  if (d?.kind === 'cpoint' && mk.creating) {
    mk.creating.pts[d.k] = d.original;
    drawCreation();
  }
  if (d?.kind === 'knife' && mk.knife) {
    if (d.priorNodes == null) mk.knife = null;
    else mk.knife.nodes.length = d.priorNodes;
    knifePreview();
  }
  if (d) controls.enabled = true;
  mk.eatMenu = false;
  clearPreview();
  snapMark(null);
});
window.addEventListener('pointermove', (e) => {
  if (!maskGroup.visible) return;
  if (mk.modal && !mk.modal.fromDrag && (e.target.closest?.('#editQuick') ||
      (!['loopcut','bridge'].includes(mk.modal.kind) && document.activeElement?.closest?.('#editQuick')) || mk.modal.invalidField)) return;
  mk.mouse = { clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey };
  const queued = !!maskMove;
  maskMove = e;
  if (queued) return;
  requestAnimationFrame(() => {
    const ev = maskMove;
    maskMove = null;
    if (!ev) return;
    if (mk.modal) {
      if (mk.modal.kind === 'loopcut' && mk.modal.m.grouped && (ev.target !== renderer.domElement || ev.timeStamp < mk.modal.started)) return;
      modalMove(ev); return;
    }
    const d = mk.drag;
    const m = maskById(mk.sel);
    if (d && d.kind === 'ring') { strokePreview(d.x, d.y, ev.clientX, ev.clientY); return; }
    if (d && d.kind === 'cpoint' && mk.creating) {
      let hit = surfaceHit(ev);
      const sn = hit && snapTarget(hit.p, null);
      if (sn) hit = { p: sn.p, n: hit.n, snap: sn };
      snapMark(sn);
      if (hit) { mk.creating.pts[d.k] = hit; d.moved = true; drawCreation(); }
      return;
    }
    if (!d && previewInput(m) && !mk.creating && ev.target === renderer.domElement && !ev.buttons) {
      previewHover(ev,m);
      return;
    }
    relaxCursor(ev);
    if (d && d.kind === 'relax') {
      if (!d.go && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 4) d.go = true;
      if (d.go) relaxAt(d.st, d.m, ev.clientX, ev.clientY);
      return;
    }
    if (d && d.kind === 'knife' && mk.knife) {  // dragging pulls ONE straight piece from the press to the mouse,
      if (!d.moved && Math.hypot(ev.clientX - d.lx, ev.clientY - d.ly) < 8) return;  // not the hand's wobble
      const end = knifeNode(ev, m);
      if (!end) return;
      if (d.moved) mk.knife.nodes.pop();
      mk.knife.nodes.push(end);
      d.moved = true;
      knifePreview();
      return;
    }
    if (d && d.kind === 'part') {  // dragging an edge or face moves it (and the rest of the selection when it is chosen)
      if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 4) return;
      const selected = selectionFor(d.m)?.selected;
      const inSel = selected?.has(d.ed ? ekey(d.ed.a, d.ed.b) : d.fi);
      if (!inSel) { if (d.ed) selectEdge(d.ed, false); else selectFace(d.fi, false); }
      mk.drag = null;
      startGrab(true);
      return;
    }
    if (d && (d.kind === 'vertex' || d.kind === 'edge')) {
      if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 4 && !d.moved) return;
      if (d.kind === 'vertex' && d.m.space) {
        // Free polygon points have no reference surface. Use the normal G
        // transaction, including its magnet, merge toggle and cancel rules.
        selectPoint(d.i, false);
        mk.drag = null;
        startGrab(true, null, { clientX: d.x, clientY: d.y });
        modalMove(ev);
        return;
      }
      const q = d.kind === 'vertex' ? planeOf(d.m, d.i) : null;  // a rigid point slides in its plane
      const point = d.kind === 'vertex' && d.m.v[d.i];
      const hit = q ? { p: rayOnPlane(ev,q) } : point && rulePosition(d.m,d.i,point) ? { p: planeHit(ev,d.before.v[d.i]) } : surfaceHit(ev);
      if (!hit?.p) return;
      d.moved = true;
      if (d.kind === 'vertex') {
        moveVertex(d.m, d.i, hit.p);
        d.snap = ev.ctrlKey ? null : snapOwnOrOther(d.m, d.i, new Set([d.i, d.m.mir[d.i]]));  // Ctrl: no snapping
        snapMark(d.snap);
      } else {
        if (!d.ex) {
          if (!d.ed.border) { maskStatus('Nur Randkanten lassen sich nach außen ziehen.'); return; }
          d.ex = startExtrude(d.m, d.ed.a, d.ed.b, d.start);
        }
        dragExtrude(d.m, d.ex, hit.p);
        d.snaps = ev.ctrlKey ? [] : extrudeSnaps(d.m, d.ex);
        snapMark(d.snaps[1] || d.snaps[0] || null);
      }
      mk.dirty.add(d.m.id);
      return;
    }
    if (!d && m && ev.target === renderer.domElement && !ev.buttons) {  // hover feedback, by select mode
      const sm = mk.selMode;
      const i = sm === 'v' ? pickVertex(ev, m) : -1;
      const ed = sm !== 'f' && i < 0 ? pickEdge(ev, m) : null;
      const fi = sm === 'f' ? pickFace(ev, m) : -1;
      const hov = i >= 0 ? { i } : ed ? { edge: ed } : fi >= 0 ? { face: fi } : null;
      const id = (h) => (!h ? '' : h.i != null ? `v${h.i}` : h.edge ? `e${h.edge.a},${h.edge.b}` : `f${h.face}`);
      const changed = id(hov) !== id(mk.hover);
      mk.hover = hov;
      if (changed) refreshSelection(m);
      vp.classList.toggle('on-point', i >= 0);
      vp.classList.toggle('on-edge', !!ed || fi >= 0);
    }
    updatePathPreview(ev, m);
  });
});

window.addEventListener('pointerup', (e) => {
  if (mk.modal) { modalUp(e); return; }
  const d = mk.drag;
  if (!d) return;
  mk.drag = null;
  controls.enabled = true;
  snapMark(null);
  const click = Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 4 && !d.moved;
  if (d.kind === 'ring') { finishStroke(d.x, d.y, e.clientX, e.clientY); return; }
  if (d.kind === 'cpoint') return;
  // Alt+click selects during pointerdown. Re-enable the toolbar after capture ends.
  if (d.kind === 'none') { updateMaskBar(); return; }
  if (d.kind === 'path') {
    clearPreview();
    if (!click || maskById(mk.sel) !== d.m || mk.selMode !== d.mode) return;
    const target = elementAt(e, d.m);
    if (target == null) return;
    const previous = selectionFor(d.m);
    const start = previous?.anchor;
    const path = start == null ? [target] : pathTo(d.m, target);
    if (!path) { maskStatus('Kein zusammenhängender Pfad zum Ziel.', true); return; }
    // Extend a chain from its last confirmed element. Recomputing from the
    // original anchor flips a closed ring at the halfway point.
    setElements(d.m, [...(previous?.selected || []), ...path], target, previous?.loose);
    updateSelection(d.m);
    maskStatus('');
    return;
  }
  if (d.kind === 'relax') {
    if (!d.go && d.pt >= 0) { selectPoint(d.pt, true); return; }  // Shift+click on a point, edge or face
    if (!d.go && d.ed) { selectEdge(d.ed, true); return; }
    if (!d.go && d.fi >= 0) { selectFace(d.fi, true); return; }
    if (d.st.moved) { pushHistory(d.m, d.before); saveMask(d.m); mk.dirty.add(d.m.id); updateMaskBar(); }
    return;
  }
  if (d.kind === 'knife') {  // the line goes on until Ctrl is let go
    return;  // Enter cuts
  }
  if (d.kind === 'click') {
    if (!click || !mk.creating || mk.creating.saving || mk.creating.pts.length === 4) return;
    let hit = surfaceHit(e);
    if (!hit) { maskStatus('Direkt auf das Modell klicken.', true); return; }
    const sn = snapTarget(hit.p, null);
    if (sn) hit = { p: sn.p, n: hit.n, snap: sn };
    mk.creating.pts.push(hit);
    drawCreation();
    updateMaskBar();
    return;
  }
  if (d.kind === 'part') {  // a click on an edge or face chooses it
    if (d.ed) selectEdge(d.ed, false); else selectFace(d.fi, false);
    return;
  }
  if (d.kind === 'empty') {
    if (click && mk.selPts.size && overPreview(e,maskById(mk.sel))) return;
    if (click) { clearSel(); if (mk.pick != null) { mk.pick = null; mk.dirty.add(mk.sel); } updateMaskBar(); }
    return;
  }
  const m = d.m;
  if (d.kind === 'vertex') {
    if (click || !d.moved) { selectPoint(d.i, false); return; }  // a click selects (J connects two selected points)
    dropSnaps(m, [d.snap]);  // onto an own point: merged, onto another mask: shared
    pushHistory(m, d.before);
    saveMask(m);
  } else if (d.kind === 'edge') {
    if (d.ex) {
      dropSnaps(m, d.snaps || []);  // e.g. closing a ring: the new edge lands on points already there
      pushHistory(m, d.before);
      saveMask(m);
    }
    else if (click) {
      const hit = surfaceHit(e);
      insertOnEdge(m, d.ed.a, d.ed.b, hit ? hit.p : edgePoint(m, d.ed.a, d.ed.b, d.ed.t));
      pushHistory(m, d.before);
      saveMask(m);
    }
  }
  mk.pick = null;
  mk.dirty.add(m.id);
  renderFolders();
});

// right click: cancels a running cut (an action like G is cancelled in pointerdown); deleting is X / Entf now
vp.addEventListener('contextmenu', (e) => {
  if (e.target !== renderer.domElement || !maskActive()) return;
  if (mk.modal || mk.knife || mk.drag || mk.eatMenu) {
    mk.eatMenu = false;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (mk.knife) { mk.knife = null; knifePreview(); updateMaskBar(); maskStatus('Schnitt abgebrochen.'); }
  }
}, true);

$('editMirrorApply').addEventListener('click',applyMirror);
$('maskMirror').addEventListener('change', (e) => {
  if (mk.creating) {
    if (mk.creating.saving) return;
    mk.creating.mirror = e.target.checked;
    drawCreation();
    updateMaskBar();
    return;
  }
  const m = maskById(mk.sel);
  if (!m) return;
  if (freeMesh(m)) {
    showMirror(m,e.target.checked);
    mk.dirty.add(m.id);
    updateMaskBar();
    return;
  }
  if (mk.modal || mk.drag || mk.knife || mk.modPreview || mk.joinPending) { updateMaskBar(); return; }
  pushHistory(m, snapshot(m));
  m.mirror = e.target.checked;
  if (m.mirror) autoPair(m);
  mk.dirty.add(m.id);
  saveMask(m);
});
$('maskUndo').addEventListener('click', undoMask);
$('maskCancelCreate').addEventListener('click', cancelCreate);
$('maskDone').addEventListener('click', () => { if (mk.creating) finishCreate(); else selectMask(null); });
