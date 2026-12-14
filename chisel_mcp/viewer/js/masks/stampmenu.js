// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $ } from '../core.js';
import { mk } from '../scene.js';
import { maskById } from './state.js';
import { selectionFor } from './selection.js';
import { polygonPlan } from './polygonplan.js';
import { openScrew } from './screwpanel.js';
import { runPolygon } from './polygonedit.js';

// An orthographic preview of the exact computed contour. No mesh or history writes until confirmation.
export function installStamp(close) {
  const pane=$('editStamp'), shape=$('editStampShape'), size=$('editStampSize');
  const hole=$('editStampHole'), apply=$('editStampApply');
  let target=null, selection=null, last=null;
  function options() { return {shape:shape.value,size:Number(size.value),hole:hole.checked}; }
  function redraw() {
    if (pane.hidden) return;
    const m=maskById(mk.sel);
    const plan=m && m===target && selectionFor(m)===selection && polygonPlan('stamp',m,selection,options());
    last=plan || null;
    apply.disabled=!last;
    apply.textContent=window.chiselT(hole.checked?'Loch stanzen':'Kontur schneiden');
    $('editStampInvalid').hidden=!!last;
    $('editStampView').hidden=!last;
    $('editStampPercent').textContent=size.value+' %';
    if (!last) return;
    const {outer,inner}=last;
    const scale=64/Math.max(...outer.map(([x,y])=>Math.max(Math.abs(x),Math.abs(y))));
    const path=points=>'M'+points.map(([x,y])=>[120+x*scale,74-y*scale].join(',')).join('L')+'Z';
    $('editStampPatch').setAttribute('d',path(outer)+(hole.checked?path(inner):''));
    $('editStampRim').setAttribute('d',path(inner));
  }
  for (const el of [size,hole,shape]) el.addEventListener('input',redraw);
  // Switch previews without committing the stamp or making a first hole.
  $('editStampScrew').addEventListener('click',()=>{
    if (!target || maskById(mk.sel)!==target || selectionFor(target)!==selection ||
        mk.knife || mk.joinPending || mk.drag || mk.modal || mk.modPreview) return;
    close();
    openScrew(true);
  });
  $('editStampCancel').addEventListener('click',close);
  apply.addEventListener('click',()=>{
    const before=last;
    redraw();
    if (!last || !before || JSON.stringify(last.inner)!==JSON.stringify(before.inner)) return;
    const opts=options();
    close();
    runPolygon('stamp',opts);
  });
  return {
    show() {
      target=maskById(mk.sel);
      selection=target && selectionFor(target);
      shape.value='circle'; size.value='65'; hole.checked=false;
      pane.hidden=false; redraw();
    },
    hide() { pane.hidden=true; last=target=selection=null; },
    redraw,
  };
}
