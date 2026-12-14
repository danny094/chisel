// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- start screen: the overview. Projects of the chosen time range (or the archive) as cards with their preview,
// below them the linked Blender folders.
import { archive, openProject, remove } from './actions.js';
import { el, fileCard, folderCard } from './cards.js';
import { rangeWord, shown, st } from './data.js';

function projectMenu(p) {
  if (p.archived) return [['Wiederherstellen', () => archive(p.name, false)], ['Löschen …', () => remove(p.name), true]];
  if (p.name === st.data.current) return [['Archivieren', () => archive(p.name, true)]];  // the open one stays
  return [['Archivieren', () => archive(p.name, true)], ['Löschen …', () => remove(p.name), true]];
}

function emptyText() {
  if (st.filter === 'archive') return 'Keine archivierten Projekte.';
  if (st.filter === 'recent') return 'Noch keine Projekte. „Neues Projekt“ legt eins an.';
  return 'In diesem Zeitraum gibt es keine Projekte.';
}

export function renderOverview(main) {
  const inArchive = st.filter === 'archive';
  main.append(el('h1', null, inArchive ? 'Archiv' : 'Projekte'),
    el('p', 'start-note', inArchive ? 'Archivierte Projekte. Über ⋯ lassen sie sich wiederherstellen.'
      : 'Vorschau des gespeicherten Projektstands'));
  const projects = shown();
  if (projects.length) {
    const grid = el('div', 'start-grid');
    for (const p of projects) {
      grid.append(fileCard({
        name: p.name,
        sub: rangeWord(p.last),
        current: p.name === st.data.current,
        thumb: p.thumb ? `/api/start/thumb/${encodeURIComponent(p.name)}.png?v=${p.active}` : null,
        onOpen: () => openProject(p.name),
        menu: projectMenu(p),
      }));
    }
    main.append(grid);
  } else {
    main.append(el('p', 'start-empty', emptyText()));
  }
  if (inArchive) return;
  main.append(el('hr'), el('h2', null, 'Ordner'));
  const linked = st.data?.linked || [];
  if (!linked.length) {
    main.append(el('p', 'start-empty', 'Noch keine Ordner. Über „Vorhandenes öffnen …“ fügst du einen Blender-Ordner hinzu.'));
    return;
  }
  const grid = el('div', 'start-grid');
  for (const f of linked) {
    grid.append(folderCard({
      name: f.name,
      sub: f.missing ? 'Ordner nicht gefunden' : 'Verknüpfter Blender-Ordner',
      missing: f.missing,
      onOpen: () => { st.folder = { root: f.path, path: f.path }; st.render(); },
    }));
  }
  main.append(grid);
}
