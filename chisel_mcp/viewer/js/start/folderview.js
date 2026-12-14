// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- start screen: a linked Blender folder. Its .blend files as cards (a click makes a project from a working copy,
// the original stays as it is) and its subfolders; the path above leads back.
import { api, showError } from '../core.js';
import { openBlendPath, unlinkFolder } from './actions.js';
import { el, fileCard, folderCard } from './cards.js';
import { st } from './data.js';

const base = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;

function go(path) {
  st.folder = path ? { ...st.folder, path } : null;
  st.render();
}

function crumbs(root, path) {
  const nav = el('nav', 'start-crumbs');
  nav.setAttribute('aria-label', 'Pfad');
  const home = el('button', null, 'Projekte');
  home.type = 'button';
  home.addEventListener('click', () => go(null));
  nav.append(home);
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const rest = path.slice(root.length).split(/[\\/]/).filter(Boolean);
  let at = root;
  [base(root), ...rest].forEach((part, i) => {
    if (i) at = at.replace(/[\\/]$/, '') + sep + part;
    const target = at;
    const b = el('button', null, part);
    b.type = 'button';
    b.dataset.noi18n = '';
    b.disabled = target === path;
    b.addEventListener('click', () => go(target));
    nav.append(el('span', null, '/'), b);
  });
  return nav;
}

export async function renderFolder(main) {
  const { root, path } = st.folder;
  const seq = st.seq;
  let data;
  try {
    data = await api(`/api/files/blend?dir=${encodeURIComponent(path)}`);
  } catch (err) {
    showError(err.message);
    data = { dir: null, entries: [] };
  }
  if (seq !== st.seq) return;  // the screen was drawn anew meanwhile
  const title = el('h1', null, base(path));
  const where = el('p', 'start-note', path);
  title.dataset.noi18n = where.dataset.noi18n = '';
  const unlink = el('button', 'start-btn', 'Verknüpfung entfernen');
  unlink.type = 'button';
  unlink.title = 'Chisel vergisst den Ordner; der Ordner und seine Dateien bleiben, wo sie sind.';
  unlink.addEventListener('click', () => unlinkFolder(root));
  const head = el('div', 'start-folderhead');
  const names = el('div');
  names.append(title, where);
  head.append(names, unlink);
  main.append(crumbs(root, path), head,
    el('p', 'start-hint', 'Erst beim Öffnen einer .blend-Datei entsteht ein Chisel-Projekt aus einer Arbeitskopie. Das Original bleibt unverändert.'));
  // the server falls back to the home folder when a folder is gone; show that as missing, not as its content
  if (data.dir !== path) {
    main.append(el('p', 'start-empty', 'Der Ordner ist nicht mehr da. „Verknüpfung entfernen“ nimmt ihn aus der Übersicht.'));
    return;
  }
  const files = data.entries.filter((e) => e.kind === 'blend');
  const dirs = data.entries.filter((e) => e.kind === 'dir');
  main.append(el('h3', null, 'Blender-Dateien'));
  if (files.length) {
    const grid = el('div', 'start-grid');
    for (const f of files) grid.append(fileCard({ name: f.name, sub: 'Blender-Datei', onOpen: () => openBlendPath(f.path) }));
    main.append(grid);
  } else {
    main.append(el('p', 'start-empty', 'Hier liegen keine Blender-Dateien.'));
  }
  if (!dirs.length) return;
  const grid = el('div', 'start-grid');
  for (const d of dirs) grid.append(folderCard({ name: d.name, onOpen: () => go(d.path) }));
  main.append(el('hr'), el('h2', null, 'Unterordner'), grid);
}
