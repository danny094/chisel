// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

const viewer = resolve(process.argv[2] ?? new URL('../chisel_mcp/viewer', import.meta.url).pathname);
const html = readFileSync(resolve(viewer, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="(js\/i18n[^"]+)"/g)].map(([, script]) => script);

function translators(language) {
  const ctx = {
    window: { alert() {}, confirm() {}, prompt() {} },
    document: { body: { nodeType: 0 }, documentElement: {}, getElementById: () => null },
    localStorage: { getItem: () => language },
    MutationObserver: class { observe() {} },
  };
  vm.createContext(ctx);
  for (const script of scripts) vm.runInContext(readFileSync(resolve(viewer, script), 'utf8'), ctx);
  return ctx.window.chiselT;
}

const en = translators('en');
const de = translators('de');
const cases = [
  ['Checkpoint fehlgeschlagen: Projektstand in Chisel gespeichert. Blender-Synchronisierung fehlgeschlagen. Blender würde die Polygontopologie ändern.',
   'Could not save checkpoint: Project state saved in Chisel. Blender sync failed. Blender would change the polygon topology.'],
  ['Flächengruppen …','Face groups…'],
  ['Schutzmaske','Protective mask'],
  ['Kanten ausnehmen','Exclude edges'],
  ['Schutz aktiv · anzeigen','Mask active · show overlay'],
  ['Bevel: geschützte, verborgene oder ungeeignete Kanten ausgelassen.','Bevel skipped protected, hidden or ineligible edges.'],
  ['1 Punkt gewählt', '1 point selected'],
  ['2 Punkte gewählt', '2 points selected'],
  ['Aufräumen fehlgeschlagen: Kante 5 · Fehler $1', 'Clean-up failed: Kante 5 · Fehler $1'],
  ['Ansicht Rechts (X)', 'View Right (X)'],
  ['Ansicht Unten (−Z)', 'View Bottom (−Z)'],
  ['Bevel würde Flächen auf null verkleinern. Breite reduzieren.', 'Bevel would collapse faces to zero area. Reduce the width.'],
  ['Kleinere Breite prüfen', 'Check a smaller width'],
  ['Geprüfte Breite übernehmen: 13.59 mm', 'Use verified width: 13.59 mm'],
  ['Netz ▾', 'Mesh ▾'],
  ['Flächen setzen', 'Place faces'],
  ['Teile ▾', 'Parts ▾'],
  ['An Kanten trennen', 'Split edges'],
  ['Ziel-Kantenlänge (mm)', 'Target edge length (mm)'],
  ['Blender-Netz erzeugen', 'Generate Blender mesh'],
  ['Abgewickelte Kontrollgitter anzeigen (U)', 'Show unwrapped control cages (U)'],
  ['Aktive Maske: Maske · Ordner', 'Active mask: Maske · Ordner'],
  ['Form · Ordner', 'Shape · Ordner'],
  ['Maske „Wange „innen““ ausblenden', 'Hide mask “Wange „innen“”'],
  ['Neue Maske in „Ordner“', 'New mask in “Ordner”'],
  ['„Neues Projekt“ löschen?', 'Delete “Neues Projekt”?'],
  ['Projektwechsel fehlgeschlagen: Blender internal error', 'Could not switch projects: Blender internal error'],
  ['constructor', 'constructor'],
  ['Aus', 'Off'],
];
for (const [source, expected] of cases) {
  assert.equal(en(source), expected);
  assert.equal(de(source), source);
}
// English server and viewer messages get German in the German viewer
const english = [
  ['Mask not found.', 'Maske nicht gefunden.'],
  ['The masks have changed. Reload before joining.', 'Die Masken wurden inzwischen geändert. Lade sie neu, bevor du sie verbindest.'],
  ['Incomplete join undo.', 'Das Verbinden wurde nicht vollständig rückgängig gemacht.'],
];
for (const [source, expected] of english) {
  assert.equal(de(source), expected);
  assert.equal(en(source), source);
}
console.log(`VIEWER I18N OK (${cases.length + english.length} cases in EN and DE)`);
