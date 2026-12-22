// SPDX-License-Identifier: AGPL-3.0-or-later
// F accepts two explicit vertices or a rim. The boundary tools still require edges.
import { mk } from '../scene.js';
import { maskStatus, setSelMode } from './bar.js';
import { maskById } from './state.js';
import { changingGeometry, freeMesh } from './workmode.js';
import { selectionFor, setElements } from './selection.js';
import { polygonPlan, borderHint, borderRestriction } from './polygonplan.js';
import { startBridge } from './bridgemodal.js';
import { hooks } from '../core.js';
import { snapshot, pushHistory } from './edit.js';
import { edgesOf } from './pick.js';
import { saveMask } from './save.js';
import { canAppend, runPolygon } from './polygonedit.js';

export function boundaryContext(m, sel) {
  if (!freeMesh(m)) return {};
  if (mk.knife || mk.tool === 'knife') return {hint:'Messer zuerst beenden oder abbrechen.'};
  if (mk.tool !== 'edit' || changingGeometry(mk)) return {hint:'Laufende Bearbeitung zuerst bestätigen oder abbrechen.'};
  if (sel?.mode !== 'e' || !sel.selected.size) return {hint:'Nur die Kanten des Lochrands wählen.'};
  if (polygonPlan('fill',m,sel)) return {action:'fill'};
  if (polygonPlan('bridge',m,sel)) return {action:'bridge'};
  return {hint:borderHint(m,sel)};
}

export function runBoundary(expected) {
  const m = maskById(mk.sel);
  if (!freeMesh(m)) return;
  if (expected==='bridge') return startBridge(m);
  const sel=selectionFor(m);
  if (!expected && mk.selMode==='v' && mk.selPts.size===2 && mk.tool==='edit' &&
      !changingGeometry(mk) && !mk.knife && !mk.joinPending && !mk.creating) {
    const pair=[...mk.selPts].sort((a,b)=>a-b), id=pair.join(',');
    if (!canAppend(m,pair)) return;
    const reason=borderRestriction(m,{mode:'e',selected:new Set([id])});
    if (reason) return maskStatus(reason,true);
    const en=window.chiselLang==='en';
    if (edgesOf(m).has(id))
      return maskStatus(en?'Edge already exists.':'Kante bereits vorhanden.',true);
    // Refuse points that coincide at project storage precision.
    if (['x','y','z'].every(k=>Math.round(m.v[pair[0]][k]*1e5)===Math.round(m.v[pair[1]][k]*1e5)))
      return maskStatus(en?'Points too close.':'Punkte zu nah beieinander.',true);
    pushHistory(m,{...snapshot(m),clipboardSelection:hooks.clipSelection(m)});
    m.wires=[...(m.wires||[]),pair].sort(([a,b],[c,d])=>a-c||b-d);
    mk.pick=mk.hover=mk.pathPreview=null;
    mk.dirty.add(m.id);
    setSelMode('e');
    setElements(m,[id],id);
    setSelMode('e');
    if (saveMask(m,{}, {topologyOnly:true}))
      maskStatus(en?'Edge created.':'Kante erstellt.');
    return;
  }
  const {action,hint} = boundaryContext(m,sel);
  if (!action || (expected && action !== expected)) {
    maskStatus(hint || 'Die Auswahl hat sich geändert.', true, {m,tool:mk.tool,mode:mk.selMode,selection:selectionFor(m)});
    return;
  }
  if (action==='bridge') return startBridge(m);
  runPolygon(action);
}
