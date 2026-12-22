// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Bind existing modal commands. Keyboard paths retain their own hover fallbacks.
import { boundaryContext, runBoundary } from './boundarycommand.js';
import { polygonPlan, stampHint } from './polygonplan.js';
import { openScrew } from './screwpanel.js';
import { runPolygon } from './polygonedit.js';
import { mk } from '../scene.js';
import { updateMaskBar } from './bar.js';
import { modifierInput, startBevel } from './bevelmodal.js';
import { planConnect } from './edit.js';
import { extrudeInput } from './extruderegion.js';
import { startInset } from './insetmodal.js';
import { previewInput } from './modview.js';
import { edgesOf } from './pick.js';
import { connectInput, connectSelected, mergeSelected, startGrab, startExtrudeSel } from './select.js';
import { selectionFor } from './selection.js';
import { planSplit } from './split.js';

function command(label, short, icon, run) {
  return {label,short,icon, run(options) {
    run(options);
    if (mk.modal?.m?.grouped && ['grab','extrude'].includes(mk.modal.kind)) mk.modal.fromButton = true;
    updateMaskBar();
  }};
}
export const actions = new Map([
  ['grab', command('Verschieben','G','move',startGrab)],
  ['extrude', command('Extrudieren','E','edit_extrude',startExtrudeSel)],
  ['inset', command('Inset','I','edit_inset',startInset)],
  ['bevel', command('Bevel','Strg+B','bevel',startBevel)],
  ['merge', command('Vereinen','M','edit_merge',mergeSelected)],
  ['connect', {...command('Punkte verbinden','J','edit_connect',connectSelected),
    wheelLabel:window.chiselLang==='en' ? 'Connect' : 'Verbinden'}],
  ['dissolveVerts', command('Punkte auflösen',null,'poly_dissolve_faces',()=>runPolygon('dissolveVerts'))],
  ['dissolve', command('Flächen auflösen',null,'poly_dissolve_faces',options=>runPolygon('dissolve',options))],
  ['bridge', command('Überbrücken …',null,'poly_bridge',()=>runBoundary('bridge'))],
  ['fill', command('Rand füllen','F','fill_hole',()=>runBoundary('fill'))],
  ['poke', command('Fläche auffächern',null,'poly_poke',()=>runPolygon('poke'))],
  ['stamp', {label:'Form stanzen …',icon:'poly_stamp_contour',submenu:true}],
  ['replace', command('Ersetzen …',null,'poly_replace_preset',openScrew)],
  // Keep the original maskSplit button and its save/undo handler.
  ['split', {label:'An Kanten trennen', icon:'edit_split_edges'}],
]);

export function editContext(m, idle) {
  const visible = new Set();
  const sel = idle && m ? selectionFor(m) : null;
  if (idle && m?.grouped && m.space && mk.selPts.size) visible.add('grab');
  if (sel?.selected.size) {
    if (mk.selMode === 'e' && !modifierInput(m).error) visible.add('bevel');
    if (!previewInput(m)) {
      for (const key of ['dissolve','poke','stamp']) {
        if (polygonPlan(key,m,sel)) visible.add(key);
      }
      if (sel.mode==='f' && m.grouped && m.space) visible.add('replace');
      const { faces, edges } = extrudeInput(m);
      if (faces.length || edges.length) visible.add('extrude');
      if (faces.length) visible.add('inset');
      if (mk.selMode === 'v') {
        if (mk.selPts.size > 1) visible.add('merge');
        if (polygonPlan('dissolveVerts',m,sel)) visible.add('dissolveVerts');
        const pair = connectInput(m);
        if (pair.length === 2 && planConnect(m, ...pair)) visible.add('connect');
      }
      if (mk.selMode === 'e') {
        try {
          planSplit(m,sel.selected,edgesOf(m),mk.list.filter(other => other !== m));
          visible.add('split');
        } catch { /* This is a normal ineligible selection. */ }
      }
    }
  }
  let hint='';
  if (sel?.mode==='v' && m.space && m.grouped && sel.selected.size===2 && !visible.has('connect')) {
    hint='Zwei nicht benachbarte Punkte einer gemeinsamen Fläche mit gültiger Innendiagonale wählen. Formbindungen beachten.';
  } else if (sel?.mode==='v' && m.space && m.grouped && sel.selected.size && !visible.has('dissolveVerts')) {
    hint='Auflösen braucht ungeschützte Zwischenpunkte mit je zwei Kanten.';
  } else if (sel?.mode==='e' && sel.selected.size) {
    const boundary=boundaryContext(m,sel);
    if (boundary.action) visible.add(boundary.action);
    hint=boundary.hint || '';
  } else if (sel?.mode==='f' && !previewInput(m) && !visible.has('stamp')) hint=stampHint(m,sel);
  if (idle && mk.selMode==='e' && m?.grouped && m.space && mk.tool==='edit' && !mk.knife)
    visible.add('bridge');
  return {visible, selection:sel, hint};
}
