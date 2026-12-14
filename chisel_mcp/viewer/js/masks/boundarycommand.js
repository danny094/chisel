// SPDX-License-Identifier: AGPL-3.0-or-later
// Both F and Tools operate only on the explicit, editable base edge IDs.
import { mk } from '../scene.js';
import { maskStatus } from './bar.js';
import { maskById } from './state.js';
import { changingGeometry, freeMesh } from './workmode.js';
import { selectionFor } from './selection.js';
import { polygonPlan, borderHint } from './polygonplan.js';
import { runPolygon } from './polygonedit.js';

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
  const {action,hint} = boundaryContext(m,selectionFor(m));
  if (!action || (expected && action !== expected)) {
    maskStatus(hint || 'Die Auswahl hat sich geändert.', true, {m,tool:mk.tool,mode:mk.selMode,selection:selectionFor(m)});
    return;
  }
  runPolygon(action);
}
