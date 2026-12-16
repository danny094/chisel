// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// English for the start screen (js/start/) and the folder use of the file chooser. Loaded after i18n_sculpt.js and
// before i18n.js: it adds to the same tables.
(() => {
  const more = window.chiselI18nMore;
  Object.assign(more.exact, {
    'Laufende Maskenbearbeitung zuerst bestätigen oder abbrechen.': 'Confirm or cancel the current mask edit first.',
    'path fehlt': 'Path is required',
    'Projektübersicht': 'Project overview',
    'Projektübersicht: Projekte öffnen, neu anlegen, Blender-Dateien und -Ordner öffnen':
      'Project overview: open projects, make new ones, open Blender files and folders',
    'Projekte': 'Projects', 'Neues Projekt': 'New project', 'Vorhandenes öffnen …': 'Open existing …',
    'Blender-Datei öffnen (.blend)': 'Open Blender file (.blend)', 'Blender-Ordner hinzufügen': 'Add Blender folder',
    'Zeitraum': 'Time range', 'Zuletzt geöffnet': 'Recently opened', 'Heute': 'Today', 'Gestern': 'Yesterday',
    'Letzte Tage': 'Last few days', 'Letzte Woche': 'Last week', 'Letzter Monat': 'Last month',
    'Ältere Projekte': 'Older projects', 'Älter': 'Older', 'Archiv': 'Archive', 'Pfad': 'Path',
    'Vorschau des gespeicherten Projektstands': 'Preview of the saved project state',
    'Archivierte Projekte. Über ⋯ lassen sie sich wiederherstellen.': 'Archived projects. ⋯ brings them back.',
    'Keine archivierten Projekte.': 'No archived projects.',
    'Noch keine Projekte. „Neues Projekt“ legt eins an.': 'No projects yet. “New project” makes one.',
    'In diesem Zeitraum gibt es keine Projekte.': 'No projects in this time range.',
    'Noch keine Ordner. Über „Vorhandenes öffnen …“ fügst du einen Blender-Ordner hinzu.':
      'No folders yet. “Open existing …” adds a Blender folder.',
    'Verknüpfter Blender-Ordner': 'Linked Blender folder', 'Ordner nicht gefunden': 'Folder not found',
    'Keine Vorschau': 'No preview', 'Archivieren': 'Archive', 'Wiederherstellen': 'Restore', 'Löschen …': 'Delete …',
    'Unterordner': 'Subfolders', 'Blender-Dateien': 'Blender files', 'Blender-Datei': 'Blender file',
    'Verknüpfung entfernen': 'Remove link',
    'Chisel vergisst den Ordner; der Ordner und seine Dateien bleiben, wo sie sind.':
      'Chisel forgets the folder; the folder and its files stay where they are.',
    'Erst beim Öffnen einer .blend-Datei entsteht ein Chisel-Projekt aus einer Arbeitskopie. Das Original bleibt unverändert.':
      'A Chisel project is made from a working copy only when you open a .blend file. The original stays unchanged.',
    'Hier liegen keine Blender-Dateien.': 'There are no Blender files here.',
    'Der Ordner ist nicht mehr da. „Verknüpfung entfernen“ nimmt ihn aus der Übersicht.':
      'The folder is gone. “Remove link” takes it off the overview.',
    'Womit möchtest du anfangen?': 'What do you want to start with?',
    'KI · Bild & 3D': 'AI · Image & 3D',
    'Ins Edit-Studio. Ohne Vorlage öffnest du dort zuerst ein Mesh.': 'Into the edit studio. Without a template you open a mesh there first.',
    'Ins Sculpt-Studio. Auf der Startkarte legst du deine erste Form an.': 'Into the sculpt studio. On its start card you lay down your first form.',
    'In den KI-Bereich. Dort wählst du zwischen Bild und 3D.': 'Into the AI area. There you choose between image and 3D.',
    'Die Wahl bestimmt die Startansicht. Dasselbe Projekt kannst du später in einem anderen Modus weiterbearbeiten.':
      'The choice sets the view you start in. You can carry on with the same project in another mode later.',
    'Projekt löschen': 'Delete project',
    'Das Chisel-Projekt und seine Arbeitskopie werden gelöscht. Verknüpfte Blender-Originale bleiben unverändert.':
      'The Chisel project and its working copy are deleted. Linked Blender originals stay unchanged.',
    'Diesen Ordner verknüpfen': 'Link this folder',
    'Der Ordner wird verknüpft und bleibt am bisherigen Speicherort.': 'The folder is linked and stays where it is.',
  });
  more.patterns.push(
    [/^„([\s\S]+)“ löschen\?$/, 'Delete “$1”?'],
    [/^Öffnen fehlgeschlagen: ([\s\S]+)$/, 'Could not open file: $1'],
    [/^Projektwechsel fehlgeschlagen: ([\s\S]+)$/, 'Could not switch projects: $1'],
    [/^Checkpoint fehlgeschlagen: ([\s\S]+)$/, (_, detail) => 'Could not save checkpoint: ' + window.chiselT(detail)],
  );
})();
