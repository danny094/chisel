// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { mk } from '../scene.js';
import { maskStatus } from './bar.js';
import { previewReady } from './modview.js';
import { previewHit } from './pick.js';
import { clearSel, selectPoint, selectEdge, selectFace } from './select.js';
import { refreshSelection } from './selview.js';

export const applyHint = 'Dieses Element entsteht durch den Bevel. Zum Bearbeiten zuerst den Modifier anwenden.';
export function previewClick(e,m) {
  if (!previewReady(m)) { maskStatus('Bevel-Vorschau wird berechnet.'); return; }
  if (mk.tool !== 'edit' || e.altKey || (e.ctrlKey && e.shiftKey) || e.button !== 0) {
    maskStatus('Für dieses Werkzeug den Bevel anwenden oder das Vorschauauge schließen.'); return;
  }
  const mode = mk.selMode, hit = previewHit(e,m,mode), add = e.shiftKey || e.ctrlKey || e.metaKey;
  mk.pick = null;
  if (hit?.baseId == null) {
    clearSel();
    maskStatus(hit ? applyHint : '');
    mk.dirty.add(m.id);
    return !!hit;
  }
  if (mode === 'v') selectPoint(hit.baseId,add);
  else if (mode === 'f') selectFace(hit.baseId,add);
  else { const [a,b] = hit.baseId.split(',').map(Number); selectEdge({a,b},add); }
  mk.dirty.add(m.id);
  maskStatus('Basiselement gewählt · G zum Verschieben.');
}
export function previewHover(e,m) {
  const mode = mk.selMode, hit = previewHit(e,m,mode);
  if ((!mk.hover && !hit) || (hit && mk.hover?.mesh === hit.mesh && mk.hover.mode === mode && mk.hover.id === hit.id)) return;
  mk.hover = hit && {...hit, mode, i:mode === 'v' ? hit.id : null, face:mode === 'f' ? hit.id : null};
  refreshSelection(m);
}
