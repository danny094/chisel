// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, showError } from '../core.js';
import { guides, renderFolders } from '../folders.js';
import { selectMask, updateMaskBar } from './bar.js';
import { chosen, setObjSel, toggleObj } from './objmode.js';
import { patchMask } from './save.js';
import { applyMaskVisibility, maskVisible } from './snap.js';
import { masksOffKey } from './state.js';
import { EYE, EYE_OFF } from '../paint.js';
import { mk } from '../scene.js';

// ---- rows in the layer tree
export function inlineRename(nameEl, current, max, save, cancel = renderFolders) {
  const input = document.createElement('input');
  input.className = 'rename';
  input.value = current;
  input.maxLength = max;
  input.setAttribute('aria-label', 'Neuer Name');
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (ok) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (!ok || !name || name === current) { cancel(); return; }
    await save(name);
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}

export function maskRow(m, depth) {
  const row = document.createElement('div');
  row.dataset.mask = m.id;
  row.className = 'lrow mask' + (m.id === mk.sel ? ' active' : '') + (maskVisible(m) ? '' : ' off');
  row.setAttribute('role', 'treeitem');
  markRow(row);
  row.title = 'Klick wählt, Umschalt/Strg+Klick dazu, Tab oder Doppelklick neben den Namen bearbeitet';
  row.setAttribute('aria-level', String(depth + 1));
  row.tabIndex = 0;
  const eye = document.createElement('button');
  eye.type = 'button';
  eye.className = 'eye';
  const shown = !mk.off.has(m.id);
  eye.innerHTML = shown ? EYE : EYE_OFF;
  eye.setAttribute('aria-pressed', String(shown));
  eye.setAttribute('aria-label', `Maske „${m.name}“ ${shown ? 'ausblenden' : 'einblenden'}`);
  eye.addEventListener('click', (e) => {
    e.stopPropagation();
    if (mk.off.has(m.id)) mk.off.delete(m.id); else mk.off.add(m.id);
    try { localStorage.setItem(masksOffKey(), JSON.stringify([...mk.off])); } catch { /* storage blocked */ }
    applyMaskVisibility();
    renderFolders();
  });
  row.append(eye);
  guides(row, depth);
  const pad = document.createElement('span');
  pad.className = 'chevpad';
  const sw = document.createElement('input');
  sw.type = 'color';
  sw.className = 'swatch';
  sw.value = m.color.toLowerCase();
  sw.setAttribute('aria-label', `Farbe der Maske „${m.name}“`);
  sw.addEventListener('click', (e) => e.stopPropagation());
  sw.addEventListener('change', () => patchMask(m, { color: sw.value }));
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = m.name;
  name.dataset.noi18nText = '';
  name.title = 'Doppelklick zum Umbenennen';
  const rename = () => inlineRename(name, m.name, 40, (n) => patchMask(m, { name: n }));
  name.addEventListener('dblclick', (e) => { e.stopPropagation(); rename(); });
  const count = document.createElement('span');
  count.className = 'count';
  count.textContent = String(m.faces.length);
  count.title = `${m.faces.length} Flächen`;
  const ren = document.createElement('button');
  ren.type = 'button';
  ren.className = 'mini';
  ren.dataset.editAction = 'rename';
  ren.textContent = '✎';
  ren.setAttribute('aria-label', `Maske „${m.name}“ umbenennen`);
  ren.addEventListener('click', (e) => { e.stopPropagation(); rename(); });
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'mini';
  del.dataset.editAction = 'delete';
  del.textContent = '×';
  del.setAttribute('aria-label', `Maske „${m.name}“ löschen`);
  del.addEventListener('click', (e) => { e.stopPropagation(); deleteMask(m); });
  row.append(pad, sw, name, count, ren, del);
  row.addEventListener('click', (e) => {  // Object Mode: choose; while editing, a click edits that mask instead
    if (e.detail >= 2) {  // a double click on the name renames (its own handler), elsewhere on the row it edits
      if (!e.target.closest?.('.name, .rename') && mk.sel !== m.id) selectMask(m.id);
      return;
    }
    if (mk.sel) { if (mk.sel !== m.id) selectMask(m.id); return; }
    if (e.shiftKey || e.ctrlKey || e.metaKey) toggleObj(m.id); else setObjSel([m.id], m.id);
  });
  row.addEventListener('keydown', (e) => {
    if (e.target !== row) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMask(mk.sel === m.id ? null : m.id); }
    if (e.key === 'F2') { e.preventDefault(); rename(); }
    if (e.key === 'Delete') { e.preventDefault(); deleteMasks(!mk.sel && mk.objSel.has(m.id) ? chosen() : [m]); }
  });
  return row;
}

// Object Mode marks on the rows, changed in place (re-rendering the list would swallow a double click)
export function markRow(row) {
  const id = row.dataset.mask;
  const picked = !mk.sel && mk.objSel.has(id);
  row.classList.toggle('picked', picked);
  row.classList.toggle('lead', picked && mk.active === id);
  row.setAttribute('aria-selected', String(id === mk.sel || picked));
}
export function markRows() { document.querySelectorAll('.lrow.mask[data-mask]').forEach(markRow); }

export const deleteMask = (m) => deleteMasks([m]);
export async function deleteMasks(ms) {
  if (!ms.length) return;
  const what = ms.length === 1 ? `Maske „${ms[0].name}“` : `${ms.length} Masken (${ms.map((m) => m.name).join(', ')})`;
  if (!window.confirm(`${what} löschen? Die Objekte in Blender werden mit entfernt.`)) return;
  for (const m of ms) {
    try {
      const res = await api(`/api/masks/${m.id}`, { method: 'DELETE' });
      if (mk.sel === m.id) selectMask(null);
      mk.list = mk.list.filter((x) => x.id !== m.id);
      mk.objSel.delete(m.id);
      if (mk.active === m.id) mk.active = null;
      mk.history.delete(m.id);
      mk.dirty.add(m.id);
      if (res.blender_warning) showError(res.blender_warning);
    } catch (err) { showError(err.message); break; }
  }
  if (!mk.list.length) mk.prepareMask = null;
  renderFolders();
  updateMaskBar();
}
