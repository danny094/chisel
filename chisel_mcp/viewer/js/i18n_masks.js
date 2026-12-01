// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// English for the mask editor's Object Mode, gizmo and key line (dev.20 and later), folders and a few panels.
// Loaded before i18n.js, which merges it into its tables: exact strings, then patterns (tried before the old ones).
window.chiselI18nMore = {
  exact: {
    // tool strip, mode menu and buttons
    'Auswählen': 'Select', 'Auswählen nach': 'Select by', 'Auswählen (Klick)': 'Select (click)', 'Auswählen (Klick, Ziehen)': 'Select (click, drag)',
    'Punkte auswählen (1)': 'Select points (1)', 'Kanten auswählen (2)': 'Select edges (2)', 'Flächen auswählen (3)': 'Select faces (3)',
    'Modus (Tab)': 'Mode (Tab)', 'Modus wechseln (Tab)': 'Switch mode (Tab)', 'Bearbeitungsmodus': 'Edit Mode', 'Werkzeuge im Objektmodus': 'Object Mode tools',
    'Verschieben': 'Move', 'Skalieren': 'Scale', 'Duplizieren': 'Duplicate', 'Verbinden': 'Join',
    'Verschieben (Pfeile an den Masken, Taste G)': 'Move (arrows on the masks, key G)', 'Verschieben (Pfeile an der Auswahl, Taste G)': 'Move (arrows on the selection, key G)',
    'Drehen (R)': 'Rotate (R)', 'Skalieren (S)': 'Scale (S)', 'Duplizieren (Umschalt+D)': 'Duplicate (Shift+D)', 'An X spiegeln (Strg+M)': 'Mirror at X (Ctrl+M)',
    'In Ordner …': 'To folder …', 'In Ordner verschieben': 'Move to folder', 'In einen anderen Ordner (M)': 'To another folder (M)',
    'Gewählte Masken zu einer verbinden (Strg+J)': 'Join the chosen masks into one (Ctrl+J)',
    'Glätten (Umschalt+Ziehen)': 'Smooth (Shift+drag)', 'Messer (K)': 'Knife (K)', 'Loch füllen (F)': 'Fill hole (F)', 'X / Entf': 'X / Del',
    // key line
    'Strg': 'Ctrl', 'Strg+Z': 'Ctrl+Z', 'Strg+J': 'Ctrl+J', 'Strg+M': 'Ctrl+M', 'Umschalt+D': 'Shift+D', 'Strg+Rechtsklick': 'Ctrl+right-click',
    'Pfeil ziehen': 'Drag arrow', 'Kreis ziehen': 'Drag circle', 'frei': 'free', 'entlang der Achse': 'along the axis',
    'Achse sperren': 'lock axis', 'ohne Einrasten': 'without snapping', 'drehen': 'rotate', 'duplizieren': 'duplicate', 'spiegeln': 'mirror',
    'verschieben, drehen, skalieren': 'move, rotate, scale', 'in Ordner': 'to folder', 'rückgängig': 'undo',
    'neue Kante ziehen, rastet ein': 'drag out a new edge, snaps', 'verschieben, rastet an Punkten und Kanten ein': 'move, snaps to points and edges',
    'zurück zu Auswählen': 'back to Select', 'Punkt / Kante / Fläche': 'point / edge / face', 'Fläche': 'Face',
    'Punkte löschen': 'delete points', 'Kanten löschen': 'delete edges', 'Flächen löschen': 'delete faces', 'Kreisgröße': 'circle size', 'Loch füllen': 'fill hole',
    // Object Mode bar, card and messages
    'Keine Maske gewählt': 'No mask chosen', 'Klick auf eine Maske wählt sie': 'Clicking a mask chooses it', 'Erst eine Maske anklicken.': 'Click a mask first.',
    'Verschieben: am Pfeil ziehen = entlang der Achse, am Kreis = frei. Klick wählt weiter aus.': 'Move: drag an arrow = along the axis, the circle = free. Clicking still chooses.',
    'Diese Maske ist schon gespiegelt (Spiegeln an).': 'This mask is already mirrored (Mirror on).',
    'Strg+J verbindet mindestens zwei gewählte Masken (Umschalt+Klick wählt dazu).': 'Ctrl+J joins at least two chosen masks (Shift+click adds to the choice).',
    'Rückgängig gemacht.': 'Undone.', 'Verschieben frei': 'Move freely',
    // Edit Mode messages
    'Strg+Rechtsklick zieht die gewählte Randkante bis zur Maus: erst zwei benachbarte Randpunkte wählen.': 'Ctrl+right-click drags the selected border edge to the mouse: select two neighboring border points first.',
    'Neues Viereck bis zur Maus. Weiter mit Strg+Rechtsklick.': 'New quad up to the mouse. Continue with Ctrl+right-click.',
    'Erst Kanten wählen oder mit der Maus auf eine Kante zeigen.': 'Select edges first, or point at an edge with the mouse.',
    'Erst Flächen wählen oder mit der Maus auf eine Fläche zeigen.': 'Select faces first, or point at a face with the mouse.',
    'Die gewählten Punkte bilden keine Kante.': 'The selected points do not form an edge.', 'Die gewählten Punkte bilden keine ganze Fläche.': 'The selected points do not form a whole face.',
    'Das wäre die ganze Maske. Im Objektmodus löscht X die Maske.': 'That would be the whole mask. In Object Mode, X deletes the mask.',
    // folders, projects, pictures, models, marking
    'Bitte einen eigenen Namen vergeben, z. B. „Kopf“.': 'Please give it a name of its own, e.g. “Head”.', 'Doppelklick zum Umbenennen': 'Double-click to rename', 'Neuer Name': 'New name',
    'Name des neuen Projekts (z. B. „Stadthaus“):': 'Name of the new project (e.g. “Townhouse”):', 'Offene Kanten': 'Open edges', 'Nicht-manifold': 'Non-manifold', 'Symmetrie X': 'Symmetry X',
    'vom Agenten': 'by the agent', 'Einstellungen': 'Settings', 'Hilfsmodell': 'helper model', 'Einblenden': 'Show', 'Scannt …': 'Scanning …', 'Speichert …': 'Saving …',
    'Linke Maus entfernt Markierungen.': 'Left mouse removes marks.', 'Erst Full Mode beenden': 'Leave Full mode first',
  },
  patterns: [
    [/^(\d+) Punkte gewählt$/, '$1 points selected'], [/^(Punkt|Kante|Fläche) (wählen|verschieben)$/, (m, w, a) => `${a === 'wählen' ? 'select' : 'move'} ${{ Punkt: 'point', Kante: 'edge', Fläche: 'face' }[w]}`],
    [/^(\d+) (Fläche|Flächen) gelöscht\.$/, (m, n) => `${n} ${n === '1' ? 'face' : 'faces'} deleted.`],
    [/^(Verschieben|Drehen|Skalieren): Maus bewegen, X \/ Y \/ Z sperrt eine Achse, Klick oder Enter übernimmt, Esc bricht ab\.$/,
      (m, k) => `${{ Verschieben: 'Move', Drehen: 'Rotate', Skalieren: 'Scale' }[k]}: move the mouse, X / Y / Z locks an axis, click or Enter applies, Esc cancels.`],
    [/^(Verschieben|Drehen|Skalieren): (?:„(.+)“|(\d+) Masken)\. Strg\+Z macht es rückgängig\.$/,
      (m, k, nm, n) => `${{ Verschieben: 'Moved', Drehen: 'Rotated', Skalieren: 'Scaled' }[k]}: ${nm ? `“${nm}”` : `${n} masks`}. Ctrl+Z undoes it.`],
    [/^Drehen: (-?\d+)°(?: um ([XYZ]))?$/, (m, a, ax) => `Rotate: ${a}°${ax ? ` around ${ax}` : ''}`],
    [/^Skalieren: ([\d.]+)×(?: entlang ([XYZ]))?$/, (m, s, ax) => `Scale: ${s}×${ax ? ` along ${ax}` : ''}`],
    [/^Verschieben entlang ([XYZ])$/, 'Move along $1'],
    [/^An X gespiegelt: (?:„(.+)“|(\d+) Masken)\.$/, (m, nm, n) => `Mirrored at X: ${nm ? `“${nm}”` : `${n} masks`}.`],
    [/^(\d+) Masken zu „(.+)“ verbunden(?:, (\d+) eingerastete Punkte zusammengelegt)?\.$/, (m, n, nm, w) => `${n} masks joined into “${nm}”${w ? `, ${w} snapped points merged` : ''}.`],
    [/^„(.+)“ verschieben nach$/, 'Move “$1” to'], [/^(\d+) Masken verschieben nach$/, 'Move $1 masks to'], [/^Nach „(.+)“ verschoben\.$/, 'Moved to “$1”.'],
    [/^(\d+) Masken gewählt, aktiv: „(.+)“$/, '$1 masks chosen, active: “$2”'], [/^(\d+) Masken gewählt$/, '$1 masks chosen'], [/^(\d+) Masken$/, '$1 masks'],
    [/^Maske „(.+)“ löschen\? Die Objekte in Blender werden mit entfernt\.$/, 'Delete mask “$1”? The objects in Blender are removed with it.'],
    [/^(\d+) Masken \(([\s\S]+)\) löschen\? Die Objekte in Blender werden mit entfernt\.$/, 'Delete $1 masks ($2)? The objects in Blender are removed with them.'],
    [/^„(.+)“ (zuklappen|aufklappen)$/, (m, nm, a) => `${a === 'zuklappen' ? 'Collapse' : 'Expand'} “${nm}”`],
    [/^(\d+) Unterordner · Doppelklick zum Umbenennen$/, (m, n) => `${n} subfolder${n === '1' ? '' : 's'} · double-click to rename`],
    [/^Bild (i\d{4}) löschen\? Das lässt sich nicht rückgängig machen\.$/, 'Delete picture $1? This cannot be undone.'],
    [/^Wo (.+) wirkt$/, 'Where $1 applies'], [/^Letzter Scan: (.+)$/, 'Last scan: $1'], [/^Clip (\d+)$/, 'Clip $1'],
    [/^(\d+ × \d+) · (.+?) \((\d+) Schritte\) · ([\s\S]*)$/, (m, a, q, n, rest) => `${a} · ${window.chiselT(q)} (${n} steps) · ${rest}`],
    // the rest of the cleanup message that the older pattern leaves German
    [/^Aufgeräumt: ([\s\S]*)$/, (m, rest) => 'Cleaned up: ' + rest.replace('nichts zu tun', 'nothing to do').replace(/(\d+)× verbunden/g, '$1× connected')
      .replace(/(\d+) Schnitte weitergeführt/g, '$1 cuts continued').replace(/(\d+) lose Punkte gelöscht/g, '$1 loose points deleted')
      .replace(/(\d+) Dreieckspaare zu Vierecken/g, '$1 triangle pairs into quads').replace(/(\d+) winzige Kanten verschmolzen/g, '$1 tiny edges merged')
      .replace(/(\d+) sehr schmale Vierecke/g, '$1 very thin quads').replace('Nicht-Vierecke', 'non-quads')
      .replace('(gelbe Punkte zeigen, wo)', '(yellow points show where)').replace('Strg+Z nimmt alles zurück.', 'Ctrl+Z undoes all of it.')],
  ],
  // German for server messages added since 0.39.2 (the server writes English)
  deExact: {
    'Scene taken over by you': 'Szene von dir übernommen', 'Body must be a JSON object': 'Der Inhalt muss ein JSON-Objekt sein',
    'The masks share no border points: the net consists of separate pieces.': 'Die Masken teilen keine Randpunkte: das Netz besteht aus getrennten Stücken.',
    'Give mask, masks or folder (masks_list shows them).': 'Maske, Masken oder Ordner angeben (masks_list zeigt sie).',
    'Blender holds its startup scene, not the project.': 'Blender zeigt seine Startszene, nicht das Projekt.',
    'LoRA name missing': 'LoRA-Name fehlt', 'No LoRAs to compare. Read the models in again first.': 'Keine LoRAs zum Abgleichen. Erst die Modelle neu einlesen.',
    'No usable image model (SDXL / SD 1.5 / SD 2 / FLUX) found.': 'Kein nutzbares Bildmodell (SDXL / SD 1.5 / SD 2 / FLUX) gefunden.',
    'Object name missing': 'Objektname fehlt',
  },
  dePatterns: [
    [/^At most (\d+) lines per project\.$/, 'Höchstens $1 Linien pro Projekt.'],
    [/^Mask '(.+)' has no faces yet\.$/, "Maske '$1' hat noch keine Flächen."], [/^Folder '(.+)' has no mask with faces yet\.$/, "Ordner '$1' hat noch keine Maske mit Flächen."],
    [/^Mask '(.+)' not found \(masks_list shows them\)\.$/, "Maske '$1' nicht gefunden (masks_list zeigt sie)."],
    [/^No model object under the mask '(.+)' to lay the net onto\.$/, "Unter der Maske '$1' liegt kein Modellobjekt, auf das das Netz passt."],
    [/^The masks lie on different objects (.+): make one net per object\.$/, 'Die Masken liegen auf verschiedenen Objekten $1: ein Netz pro Objekt anlegen.'],
    [/^Missing for FLUX\.1: ([\s\S]+)$/, 'Fehlt für FLUX.1: $1'], [/^Checksums failed: ([\s\S]*)$/, 'Prüfsummen fehlgeschlagen: $1'],
    [/^Chisel does not support (.+) checkpoints yet \(SDXL, SD 1\.5, SD 2; FLUX as separate files\)$/, '$1-Checkpoints unterstützt Chisel noch nicht (SDXL, SD 1.5, SD 2; FLUX als einzelne Dateien)'],
    [/^(Blender holds another project's scene \((.+)\)\.|Blender holds another file \((.+)\)\.|Blender holds its startup scene, not the project\.) Nothing was saved, so the state of project '(.+)' is not replaced\. [\s\S]*$/,
      (m, why, owner, file, p) => `${owner ? `Blender zeigt die Szene eines anderen Projekts (${owner}).` : file ? `Blender zeigt eine andere Datei (${file}).` : 'Blender zeigt seine Startszene, nicht das Projekt.'}`
        + ` Nichts gespeichert, der Stand von Projekt '${p}' bleibt. Im Chisel-Panel in Blender holt „Projekt laden“ den letzten Stand zurück, „Diese Szene übernehmen“ macht die jetzige Szene zum nächsten Schritt.`],
  ],
};
