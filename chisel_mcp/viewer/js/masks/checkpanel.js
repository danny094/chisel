// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the "Prüfen" panel (like Maya's Cleanup): a tick per check with its live count, "Treffer im Netz zeigen" marks
// the ticked ones red in the net, "Reparieren" fixes the ticked fixable ones in one undo step. The ticks are a
// per-viewer convenience (localStorage).
import { $ } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { CHECKS } from './checks.js';
import { repair } from './checkfix.js';
import { pushHistory, restore, snapshot } from './edit.js';
import { saveMask } from './save.js';
import { maskById } from './state.js';
import { mk } from '../scene.js';
import './parity.js';  // ?check=parity: the drawing compared with Blender (tests/mask_parity_test.py)

const KEY = 'chisel-checks';
try { (JSON.parse(localStorage.getItem(KEY)) || ['ngon', 'tri', 'concave', 'flat', 'tiny']).forEach((id) => mk.checkOn.add(id)); } catch {
  ['ngon', 'tri', 'concave', 'flat', 'tiny'].forEach((id) => mk.checkOn.add(id));
}
const remember = () => { try { localStorage.setItem(KEY, JSON.stringify([...mk.checkOn])); } catch { /* private window */ } };
const redraw = () => { if (mk.sel) mk.dirty.add(mk.sel); };

const list = $('checkList');
for (const c of CHECKS) {
  const row = document.createElement('label');
  row.className = 'check';
  row.title = c.tip;
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = mk.checkOn.has(c.id);
  box.addEventListener('change', () => { if (box.checked) mk.checkOn.add(c.id); else mk.checkOn.delete(c.id); remember(); redraw(); });
  const name = document.createElement('span');
  name.textContent = c.label;
  row.append(box, ' ', name);
  if (!c.fix) { const only = document.createElement('span'); only.className = 'muted'; only.textContent = '(nur anzeigen)'; row.append(' ', only); }
  const n = document.createElement('span');
  n.className = 'mono muted';
  n.dataset.n = c.id;
  n.style.marginLeft = 'auto';
  row.append(n);
  list.append(row);
}
$('checkShow').addEventListener('change', (e) => { mk.checkShow = e.target.checked; redraw(); });
$('checkSec').addEventListener('toggle', redraw);

export function runRepair() {
  const m = maskById(mk.sel);
  if (!m) return;
  const ids = new Set(CHECKS.filter((c) => c.fix && mk.checkOn.has(c.id)).map((c) => c.id));
  if (!ids.size) { maskStatus('Reparieren: keine reparierbare Prüfung angehakt.'); return; }
  const only = mk.selPts?.size ? ' (nur markierte)' : '';
  const raw = parseFloat($('quadWarp').value);
  const warp = Number.isFinite(raw) ? Math.max(0, Math.min(90, raw)) : 30;
  const before = snapshot(m);
  const marks = new Set(mk.selPts);
  let out;
  try { out = repair(m, ids, warp); } catch (err) {
    restore(m, before);
    mk.selPts = marks;
    maskStatus('Reparieren fehlgeschlagen: ' + err.message, true);
    return;
  }
  const parts = CHECKS.filter((c) => out[c.id]).map((c) => `${c.label} ${out[c.id]}`);
  if (!parts.length) { maskStatus(`Reparieren: nichts zu tun${only}.`); return; }
  pushHistory(m, before);
  mk.dirty.add(m.id);
  saveMask(m);
  renderFolders();
  updateMaskBar();
  maskStatus(`Repariert${only}: ${parts.join(', ')}. Strg+Z nimmt alles zurück.`);
}
$('checkFix').addEventListener('click', runRepair);
