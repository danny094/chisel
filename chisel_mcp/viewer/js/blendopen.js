// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Chisel's own file chooser (the server lists folders and .blend files, filepick.py), used by the start screen
// in two ways: chooseBlend() ("Blender-Datei öffnen": a click picks a file, a double click or "Öffnen" makes it a new
// project; the file itself is never written) and chooseFolder() ("Blender-Ordner hinzufügen": the folder shown is
// the answer). Places on the left (recent folders, Documents, Desktop, drives), the folder in the middle.
import { $, api, fmtNum, showError } from './core.js';
import { onProjectChanged, showInfo } from './projects.js';

const dlg = $('blendDialog');
let current = null;   // the folder shown
let chosen = null;    // the .blend picked
let forFolder = false;
let settle = null;    // resolves the promise of chooseBlend / chooseFolder

const mb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${fmtNum(Math.round(n / 1e3))} kB`);

function place(p, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `boplace ${cls}`;
  b.textContent = p.name;
  b.title = p.path;
  b.addEventListener('click', () => show(p.path));
  return b;
}

function pick(entry, row) {
  if (forFolder) return;
  chosen = entry;
  for (const r of $('boList').children) r.setAttribute('aria-selected', String(r === row));
  $('boSel').textContent = entry.path;
  $('boOpen').disabled = false;
}

async function show(dir) {
  try {
    const data = await api(`/api/files/blend${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`);
    current = data;
    chosen = null;
    $('boOpen').disabled = true;
    $('boSel').textContent = forFolder ? data.dir : 'Keine Datei gewählt';
    $('boDir').value = data.dir;
    $('boUp').disabled = !data.parent;
    const places = [];
    if (data.recent.length) {
      const h = document.createElement('div'); h.className = 'bolabel'; h.textContent = 'Zuletzt'; places.push(h);
      places.push(...data.recent.map((p) => place(p, 'recent')));
    }
    const h2 = document.createElement('div'); h2.className = 'bolabel'; h2.textContent = 'Orte'; places.push(h2);
    places.push(...data.places.map((p) => place(p)));
    $('boPlaces').replaceChildren(...places);
    const rows = data.entries.map((e) => {
      const row = document.createElement('div');
      row.className = `borow ${e.kind}`;
      row.setAttribute('role', 'option');
      row.tabIndex = 0;
      const name = document.createElement('span');
      name.className = 'boname';
      name.textContent = e.kind === 'dir' ? `📁 ${e.name}` : e.name;
      row.append(name);
      if (e.kind === 'blend') {
        const meta = document.createElement('span');
        meta.className = 'bometa';
        meta.textContent = `${mb(e.size)} · ${e.modified}`;
        row.append(meta);
        row.addEventListener('click', () => pick(e, row));
        row.addEventListener('dblclick', () => { pick(e, row); open(); });
      } else {
        row.addEventListener('click', () => show(e.path));
      }
      row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') row.dispatchEvent(new MouseEvent(e.kind === 'dir' ? 'click' : 'dblclick')); });
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'boempty';
      empty.textContent = data.error ? `Ordner nicht lesbar: ${data.error}` : 'Hier liegen keine Ordner oder Blender-Dateien.';
      rows.push(empty);
    }
    $('boList').replaceChildren(...rows);
    $('boList').scrollTop = 0;
  } catch (err) {
    showError(err.message);
  }
}

function finish(value) {
  const resolve = settle;
  settle = null;
  resolve?.(value);
}

// a .blend as a new project (also from a linked folder on the start screen); true when it is open
export async function openBlendFile(path) {
  showInfo(`Öffne ${path.split(/[\\/]/).pop()} …`);
  try {
    const res = await api('/api/projects/open-blend', { method: 'POST', body: JSON.stringify({ path }) });
    document.querySelector('[data-ws="3d"]')?.click();  // show the model, not the image studio
    await onProjectChanged();
    showInfo(`Geöffnet: ${res.source} → Projekt „${res.project}“`);
    return true;
  } catch (err) {
    showError(err.message);
    return false;
  }
}

async function open() {
  if (!chosen) return;
  const resolve = settle;
  settle = null;
  dlg.close();
  resolve?.(await openBlendFile(chosen.path));
}

function ask(folder) {
  forFolder = folder;
  dlg.classList.toggle('for-folder', folder);
  $('boTitle').textContent = folder ? 'Blender-Ordner hinzufügen' : 'Blender-Datei öffnen';
  $('boTip').textContent = folder ? 'Der Ordner wird verknüpft und bleibt am bisherigen Speicherort.'
    : 'Wird ein neues Projekt. Die Datei selbst bleibt unverändert, Chisel arbeitet auf einer Kopie.';
  $('boOpen').hidden = folder;
  $('boLink').hidden = !folder;
  finish(folder ? null : false);
  dlg.showModal();
  show(current?.dir || null);
  return new Promise((resolve) => { settle = resolve; });
}
export const chooseBlend = () => ask(false);   // true when a file was opened as a project
export const chooseFolder = () => ask(true);   // the folder's path, or null

dlg.addEventListener('close', () => finish(forFolder ? null : false));
$('boClose').addEventListener('click', () => dlg.close());
$('boCancel').addEventListener('click', () => dlg.close());
$('boOpen').addEventListener('click', open);
$('boLink').addEventListener('click', () => { const dir = current?.dir; finish(dir); dlg.close(); });
$('boUp').addEventListener('click', () => { if (current?.parent) show(current.parent); });
$('boDir').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); show(e.target.value.trim()); } });
