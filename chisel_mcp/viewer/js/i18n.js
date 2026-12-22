// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Viewer language: English or German. The viewer is written in German; in English this script translates every
// text node and the title/placeholder/aria-label/alt attributes as they appear (also later, through a
// MutationObserver), plus confirm/alert/prompt texts. Exact strings first, then patterns for texts with numbers
// or names. User content (project names, notes, prompts) never matches and stays as it is; mark containers with
// data-noi18n to be sure. Language: localStorage 'chisel-lang', else the browser language (de* = German).
(function () {
  let lang = 'en';
  try { lang = localStorage.getItem('chisel-lang') || ''; } catch { lang = ''; }
  if (!lang) lang = (navigator.language || 'en').toLowerCase().startsWith('de') ? 'de' : 'en';
  window.chiselLang = lang;
  document.documentElement.lang = lang;

  const EXACT = {
    'Gleichmäßig um den Objektursprung skalieren. Enter übernimmt, Esc bricht ab.':
      'Scale uniformly around the object origin. Enter to apply, Esc to cancel.',
    'Verschieben in mm. X, Y oder Z sperrt eine Achse. Enter übernimmt, Esc bricht ab.':
      'Move in mm. X, Y or Z locks an axis. Enter to apply, Esc to cancel.',
    'gleichmäßig skalieren': 'uniform scale',
    'Blender würde die Polygontopologie ändern.': 'Blender would change the polygon topology.',
    'Vier Punkte setzen, dann bestätigen': 'Place four points, then confirm',
    'Zwei Ringe zeichnen, dann bestätigen': 'Draw two rings, then confirm',
    'Ring zeichnen': 'draw a ring', 'Fertig / Enter': 'Done / Enter',
    'Zwei Ringe gesetzt. Mit Fertig oder Enter bestätigen.': 'Two rings placed. Confirm with Done or Enter.',
    'An gewählten Kanten trennen': 'Split selected edges',
    'Zum Trennen eine ungespiegelte Maske wählen.': 'Choose an unmirrored mask to split.',
    'Zuerst einen Kantenpfad auswählen.': 'Select an edge path first.',
    'Jede Schnittkante muss genau zwei Flächen verbinden.': 'Each cut edge must connect exactly two faces.',
    'Eine offene, zusammenhängende Kette ohne Verzweigung wählen.': 'Choose one continuous open chain without branches.',
    'Der Schnitt überschreitet die Punktgrenze der Maske.': 'The cut exceeds the mask vertex limit.',
    'Nur die beiden Endpunkte dürfen am Rand liegen und müssen ihn erreichen.': 'Only the two endpoints may touch the boundary, and both must reach it.',
    'Der Schnitt berührt eine nichtmannigfaltige Stelle.': 'The cut touches non-manifold geometry.',
    'Der Schnitt berührt einen mit einer anderen Maske verschweißten Punkt.': 'The cut touches a point welded to another mask.',
    'Der Pfad muss das Gebiet in genau zwei Seiten teilen.': 'The path must divide the region into exactly two sides.',
    'Kanten getrennt. Beide Schnittufer lassen sich unabhängig verschieben.': 'Edges split. The two banks can now move independently.',
    // top bar, modes, connection
    'Verbinde …': 'Connecting …', 'Blender verbunden': 'Blender connected', 'Getrennt, verbinde neu …': 'Disconnected, reconnecting …',
    'Zuschauen': 'Watch', 'Light': 'Light', 'Full': 'Full', 'Projekt': 'Project', 'Projekt wählen': 'Choose project',
    'Agent': 'Agent', 'Ansehen': 'View', 'Bearbeiten': 'Edit', 'Öffnen ▾': 'Open ▾',
    'Der Agent arbeitet, die Ansicht folgt seinen neuen Versionen': 'The agent works, the view follows its new versions',
    'Ansehen: in Ruhe drehen, Versionen durchblättern, Anmerkungen setzen; der Agent darf weiterarbeiten': 'View: turn the model, browse versions, add notes; the agent may keep working',
    'Bearbeiten: du arbeitest (Objekt, Bearbeiten, Sculpt), der Agent wartet': 'Edit: you work (object, edit, sculpt), the agent waits',
    'Verlauf': 'History', 'Referenzen': 'References', 'Notizen': 'Notes', 'Netz': 'Mesh', 'KI': 'AI', 'Teile': 'Parts',
    'einklappen': 'fold', 'ausklappen': 'unfold', 'Dock ein- oder ausklappen': 'Fold or unfold the dock', 'Unteres Dock': 'Bottom dock',
    'Verlauf, Referenzen, Notizen, Netz und KI': 'History, references, notes, mesh and AI', 'Masken und Hilfslinien': 'Masks and guide lines',
    'Arbeitsweise': 'Way of working', 'Werkzeuge': 'Tools', 'Sculpt': 'Sculpt', 'Hilfslinien': 'Guide lines',
    'Objektmodus: Masken wählen, verschieben, drehen (Tab wechselt zum Bearbeiten)': 'Object mode: choose, move, turn masks (Tab switches to edit)',
    'Bearbeiten: Die gewählte Maske bearbeiten: Punkte, Kanten, Flächen (Tab)': 'Edit: edit the chosen mask: points, edges, faces (Tab)',
    'Sculpt: Formen wie mit Ton: Pinsel, Remesh, Kugeln': 'Sculpt: shape like clay: brushes, remesh, balls',
    'Hilfslinien: Gewollte Kanten und Konturen auf das Modell legen (L)': 'Guide lines: lay intended edges and contours on the model (L)',
    'Fäden: Teile verbinden und posen (T, im Sculptmodus)': 'Threads: connect and pose parts (T, in sculpt mode)',
    '+ Neues Projekt': '+ New project', 'Bild': 'Image', '3D': '3D',
    'Zuschauen: neue Versionen des Agenten werden automatisch geladen.': 'Watch: new versions from the agent load automatically.',
    'Agent ist pausiert. Bearbeite in Blender und klicke danach „Fertig“. Deine Änderungen werden als Version gespeichert.':
      'The agent is paused. Edit in Blender, then click “Done”. Your changes are saved as a version.',
    'Du arbeitest, der Agent wartet. Deine Änderungen werden als Version gespeichert, sobald du ihn arbeiten lässt.':
      'You are working, the agent waits. Your changes are saved as a version as soon as you let it work.',
    'Agent arbeiten lassen': 'Let the agent work',
    'Ordner und Blender-Dateien': 'Folders and Blender files', 'Ordner': 'Folder', 'Orte ': 'Places', 'Zum Zuschauen wechseln: der Agent darf wieder arbeiten': 'Switch to Watch: the agent may work again',
    'Blender-Datei öffnen …': 'Open Blender file …', 'Blender-Datei öffnen': 'Open Blender file', 'Öffnen': 'Open', 'Zuletzt': 'Recent', 'Orte': 'Places',
    'Dokumente': 'Documents', 'Benutzerordner': 'Home folder', 'Keine Datei gewählt': 'No file chosen', 'Eine Ebene höher': 'One level up',
    'Pfad eingeben und Enter drücken': 'Type a path and press Enter', 'Hier liegen keine Ordner oder Blender-Dateien.': 'No folders or Blender files here.',
    'Wird ein neues Projekt. Die Datei selbst bleibt unverändert, Chisel arbeitet auf einer Kopie.': 'Becomes a new project. The file itself stays untouched, Chisel works on a copy.',
    'Eine eigene Blender-Datei (.blend) als neues Projekt öffnen. Die Datei selbst bleibt unverändert, Chisel arbeitet auf einer Kopie.':
      'Open a Blender file of your own (.blend) as a new project. The file itself stays untouched, Chisel works on a copy.',
    'Nur mit Blender-Oberfläche verfügbar': 'Only available with the Blender interface',
    'Server nicht erreichbar:': 'Server not reachable:', 'Modell konnte nicht geladen werden:': 'Could not load the model:',
    // 3D view
    '3D-Ansicht': '3D view', '3D-Modell, mit der Maus drehen': '3D model, drag to rotate', 'Ansicht drehen': 'Rotate view',
    'Ansicht entlang einer Achse': 'View along an axis', 'Ansicht zurücksetzen': 'Reset view', 'Ansicht': 'View',
    'Rechts': 'Right', 'Links': 'Left', 'Hinten': 'Back', 'Vorne': 'Front', 'Oben': 'Top', 'Unten': 'Bottom',
    'Noch kein Modell geladen': 'No model loaded yet', 'Sobald der Agent etwas anlegt, erscheint es hier.': 'As soon as the agent creates something, it shows up here.',
    'Lädt …': 'Loading …', 'Läuft …': 'Running …', 'läuft': 'running', 'Prüfe …': 'Checking …',
    'Animation': 'Animation', 'Keine Animation': 'No animation', 'Abspielen': 'Play', 'Pause': 'Pause',
    'Mausrad gedrückt: drehen · rechte Maus: verschieben · Rad: zoomen': 'Middle mouse: rotate · right mouse: pan · wheel: zoom',
    'Das Originalmodell – fest, wird nicht verändert': 'The original model: fixed, never changed',
    // notes
    'Anmerkung': 'Note', 'Anmerkung für den Agenten': 'Note for the agent', 'Anmerkungen für den Agenten': 'Notes for the agent',
    'Anmerkung löschen': 'Delete note', 'Erledigte zeigen': 'Show done', 'Klicke auf das Modell, um eine Anmerkung zu setzen': 'Click on the model to place a note',
    'Was soll der Agent übernehmen?': 'What should the agent do?', 'Kein Treffer. Klicke direkt auf das Modell.': 'Missed. Click directly on the model.',
    'Direkt auf das Modell klicken': 'Click directly on the model', 'Direkt auf das Modell klicken.': 'Click directly on the model.',
    // versions, projects
    'Versionen': 'Versions', 'Angezeigte Version': 'Version shown', 'Diese Version in Blender laden': 'Load this version in Blender',
    'Noch keine Version.': 'No version yet.', 'Verlauf in diesem Projekt': 'History of this project', 'Auslöser:': 'Made by:',
    'Fertig': 'Done', 'Abbrechen': 'Cancel', 'Löschen': 'Delete', 'löschen': 'delete', 'Hinzufügen': 'Add', 'übernehmen': 'apply',
    'Rückgängig': 'Undo', 'Rückgängig (Strg+Z)': 'Undo (Ctrl+Z)', 'keine': 'none', 'aus': 'off', 'und': 'and', 'Objekte': 'Objects',
    'Flächen': 'Faces', 'Größe (m)': 'Size (m)', 'Teile': 'Parts', 'Modell': 'Model', 'Werkzeug': 'Tool',
    // references
    'Referenzen': 'References', 'Referenz': 'Reference', 'Noch keine Referenzen.': 'No references yet.',
    'Bild hierher ziehen, einfügen (Strg+V) oder klicken': 'Drop a picture here, paste it (Ctrl+V) or click',
    'Bild ist größer als 12 MB': 'Picture is larger than 12 MB', 'z. B. Dachform so, Farben wärmer': 'e.g. roof shape like this, warmer colors',
    'ohne Ansicht': 'no view', 'In Achsenansicht hinter dem Modell zeigen': 'Show behind the model in axis views', '(Bild)': '(picture)',
    // marking parts
    'Markieren': 'Mark parts', 'Markieren geht nur auf der aktuellen Version': 'Marking only works on the current version',
    'Ebene': 'Layer', 'Ebenen': 'Layers', '+ Ebene': '+ Layer', 'Name der Ebene': 'Layer name', 'Ebene löschen': 'Delete layer',
    'Erst eine Ebene anlegen (+ Ebene)': 'Add a layer first (+ Layer)', 'Pinsel': 'Brush', 'Füllen': 'Fill', 'Radierer': 'Eraser',
    'Links und rechts gleich': 'Same on left and right', 'Farbe ignorieren (gleiches Muster)': 'Ignore color (same pattern)',
    'Linke Maus malt. Tipp: erst die Grenze malen, dann innen füllen.': 'Left mouse paints. Tip: paint the border first, then fill inside.',
    'Klick auf ein Teil füllt es bis zum nächsten Farbwechsel oder Knick der Form oder bis zu einer anderen Ebene. Gleiches Muster auf beiden Seiten: „Farbe ignorieren“.':
      'Clicking a part fills it up to the next color change, crease in the shape or another layer. Same pattern on both sides: “Ignore color”.',
    'Nichts gefüllt: dort ist schon eine andere Ebene.': 'Nothing filled: another layer is already there.',
    'Letzter Schritt zurückgenommen': 'Last step undone', 'Nichts mehr rückgängig zu machen.': 'Nothing left to undo.',
    'Noch keine Ebene. Mit': 'No layer yet. Use', 'anlegen und benennen, z. B. Helm, Tür, Dach.': 'to add one and name it, e.g. helmet, door, roof.',
    'Stärke': 'Strength', 'Kreisgröße': 'Brush size',
    // generators
    'Generatoren (lokale KI)': 'Generators (local AI)', 'Scannen': 'Scan', 'Anbinden': 'Connect', 'angebunden': 'connected',
    'bereit zum Anbinden': 'ready to connect', 'nicht lesbar': 'not readable', 'Durchsuchen (mehrere mit ; trennen)': 'Search (separate several with ;)',
    'Gesucht wird nur nach bekannten Modellen, es wird keine Dateiliste weitergegeben.': 'Only known models are looked for; no file list is shared.',
    'Kein 3D-Generator angebunden (Reiter 3D → Generatoren)': 'No 3D generator connected (3D tab → Generators)',
    '3D-Generator läuft (oben in der Leiste). Das Ergebnis erscheint im Reiter 3D als neue Version.':
      '3D generator is running (see the bar at the top). The result appears in the 3D tab as a new version.',
    // image tab
    'Bild erzeugen': 'Make a picture', 'ComfyUI anbinden': 'Connect ComfyUI', 'Suche ComfyUI …': 'Looking for ComfyUI …',
    'Noch kein ComfyUI? Einrichten …': 'No ComfyUI yet? Set it up …',
    'Öffnet das Einrichtungsskript in einem eigenen Fenster. Es zeigt vorher, was es lädt, und fragt nach.':
      'Opens the setup script in its own window. It shows what it will download and asks first.',
    'Chisel erzeugt Bilder über dein ComfyUI, in WSL oder direkt unter Windows. Beim Anbinden sucht Chisel ComfyUI und liest seine Bildmodelle und LoRAs ein. Es wird nichts heruntergeladen.':
      'Chisel makes pictures through your ComfyUI, in WSL or directly on Windows. Connecting finds ComfyUI and reads its image models and LoRAs. Nothing is downloaded.',
    'nicht angebunden': 'not connected', 'rechnet': 'working', 'ComfyUI läuft': 'ComfyUI running', 'bereit': 'ready',
    'Windows (Ordner)': 'Windows (folder)', 'Windows (folder)': 'Windows (folder)',
    'Prompt': 'Prompt', 'Nicht im Bild': 'Not in the picture', 'Größe': 'Size', 'Qualität': 'Quality', 'Seed': 'Seed',
    'Entwurf': 'Draft', 'Normal': 'Normal', 'Hoch': 'High', 'zufällig': 'random',
    'Fantasy-Krieger, ganzer Körper, T-Pose, neutraler Hintergrund, Frontansicht': 'fantasy warrior, full body, T-pose, plain background, front view',
    'unscharf, abgeschnitten, mehrere Personen': 'blurry, cropped, several people',
    'Ansichtsblatt (vorne, Seite, hinten) für 3D': 'View sheet (front, side, back) for 3D',
    'Ein breites Bild mit derselben Sache von vorne, von der Seite und von hinten. TRELLIS nutzt dann alle Ansichten: Rückseite und Profil stimmen viel besser.':
      'A wide picture of the same thing from the front, the side and the back. TRELLIS then uses all views: back and profile come out much better.',
    'LoRAs': 'LoRAs', 'Neu einlesen': 'Reload', 'Modelle und LoRAs neu einlesen': 'Read models and LoRAs again', '+ LoRA hinzufügen': '+ Add LoRA',
    'D:\\LoRAs oder D:\\LoRAs\\stil.safetensors': 'D:\\LoRAs or D:\\LoRAs\\style.safetensors',
    'Ordner oder einzelne Datei (.safetensors, Embeddings auch .pt). Bei einer Datei wird ihr ganzer Ordner eingelesen, LoRAs und Embeddings darin.':
      'A folder or a single file (.safetensors, embeddings also .pt). For a file, its whole folder is read, LoRAs and embeddings in it.',
    'Bitte einen Ordner oder eine .safetensors-Datei angeben.': 'Please give a folder or a .safetensors file.',
    'Keine LoRAs gefunden. Mit „+ LoRA hinzufügen“ einen Ordner angeben.': 'No LoRAs found. Use “+ Add LoRA” to add a folder.',
    'Embeddings': 'Embeddings', 'In den Prompt einfügen': 'Insert into the prompt',
    'Anzeige': 'Display', 'Vor der Form': 'In front of the form', 'Abstand': 'Distance',
    'Zieht das Netz zur Kamera hin, wie der Offset von Blenders Retopologie-Overlay: Größe und Umriss bleiben gleich, Beulen der Form verdecken es nicht mehr. 0 = anliegend.':
      'Pulls the net toward the camera, like the offset of Blender’s Retopology overlay: size and outline stay the same, bumps of the form no longer cover it. 0 = lying on it.',
    'Hebt das Netz zusätzlich entlang der Form an, wie eine Hülle (an dünnen Teilen steht es dann sichtbar ab). Nur Anzeige: die Punkte und das Netz für Blender ändern sich nicht.':
      'Also lifts the net along the form, like a shell (on thin parts it then stands off visibly). Display only: the points and the net for Blender do not change.',
    'Trigger abgleichen': 'Compare triggers', 'Gleiche ab …': 'Comparing …', 'Trigger:': 'Trigger:', 'Häufige Tags:': 'Common tags:',
    'Sucht die offiziellen Triggerwörter deiner LoRAs auf Civitai. Dafür geht nur die Prüfsumme jeder Datei raus, nicht die Datei selbst; kein Konto nötig.':
      'Looks up the official trigger words of your LoRAs on Civitai. Only each file’s checksum is sent, never the file itself; no account needed.',
    'Triggerwort beim Einschalten in den Prompt': 'Put the trigger word into the prompt when switched on',
    'Beim Einschalten einer LoRA ihr Triggerwort vorn in den Prompt setzen; beim Ausschalten wieder herausnehmen, wenn es noch unverändert dasteht.':
      'When a LoRA is switched on, put its trigger word in front of the prompt; take it out again when switched off, if it is still unchanged.',
    'unbekannt (nicht auf Civitai)': 'unknown (not on Civitai)', 'Vorn in den Prompt einfügen': 'Insert in front of the prompt',
    'eigene': 'own', 'Civitai': 'Civitai', 'aus der Datei': 'from the file', 'vermutet': 'guessed',
    'Von dir eingetragen': 'Typed by you', 'Offizielle Triggerwörter des Erstellers auf Civitai': 'The creator’s official trigger words on Civitai',
    'Vom Trainer in die Datei geschrieben': 'Written into the file by its trainer',
    'Aus den Trainings-Beschreibungen in der Datei geraten: kann falsch sein. Mit „Trigger abgleichen“ prüfen oder selbst eintragen.':
      'Guessed from the training captions in the file: may be wrong. Check with “Compare triggers” or type your own.',
    'Auf Civitai öffnen': 'Open on Civitai', 'Triggerwörter selbst eintragen': 'Type your own trigger words',
    'Wort, zweites Wort': 'word, second word', 'Automatisch': 'Automatic',
    'Eigene Wörter löschen und wieder Civitai, die Datei oder die Vermutung nehmen': 'Delete your own words and use Civitai, the file or the guess again',
    'Prüfsummen der LoRAs werden berechnet und bei Civitai nachgeschlagen (nur die Prüfsumme geht raus) …':
      'Computing the LoRAs’ checksums and looking them up on Civitai (only the checksum is sent) …',
    'Sampler': 'Sampler', 'Schritte': 'Steps', 'CFG': 'CFG', 'Clip Skip': 'Clip skip', 'Scheduler': 'Scheduler',
    'Gilt für dieses Modell in diesem Projekt.': 'Applies to this model in this project.', 'Vorgabe': 'Default',
    'Erzeugen': 'Generate', 'Noch kein Bild in diesem Projekt.': 'No picture in this project yet.',
    'Links einen Prompt eingeben und „Erzeugen“ klicken.': 'Enter a prompt on the left and click “Generate”.',
    'Als Referenz': 'As reference', '3D erzeugen': 'Make 3D', 'alle Ansichten': 'all views', 'Neuer Seed': 'New seed',
    'Einstellungen übernehmen': 'Reuse settings', 'Einstellungen übernommen (mit gleichem Seed).': 'Settings reused (same seed).',
    'Das Bild als Ansichtsblatt zerlegen und alle Ansichten an den Generator geben. Nur nutzen, wenn die Ansichten zusammenpassen (gleiche Teile, gleiche Anzahl): widersprechen sie sich, wird das Modell zerrissen. Dann ohne Haken nur mit der Frontansicht rechnen.':
      'Split the picture as a view sheet and give all views to the generator. Only when the views agree (same parts, same counts): if they contradict each other, the model tears. Then leave it unticked to use the front view only.',
    'Erzeugte Bilder': 'Pictures made', 'noch keine Vorlage': 'no template yet', '„Nicht im Bild“ wirkt erst ab CFG über 1': '“Not in the picture” only works with CFG above 1',
    'CFG ist hier die FLUX-Guidance (3,5 üblich), „Nicht im Bild“ wirkt nicht': 'CFG is the FLUX guidance here (3.5 is usual), “Not in the picture” has no effect',
    'Kein nutzbares Bildmodell gefunden (SDXL, SD 1.5 oder SD 2 als .safetensors in ComfyUIs Ordner checkpoints).':
      'No usable image model found (SDXL, SD 1.5 or SD 2 as .safetensors in ComfyUI’s checkpoints folder).',
    'Fehlgeschlagen': 'Failed', 'Abgebrochen.': 'Cancelled.', 'Startet …': 'Starting …',
    // model downloads
    'Modelle laden': 'Load models', 'Ladbare Modelle': 'Loadable models', 'Laden …': 'Load …', 'Weiter laden …': 'Continue …',
    'Getestete, frei lizenzierte Modelle, direkt von der Originalquelle (Hugging Face), feste Version, nach dem Laden per Prüfsumme geprüft. Sie kommen in die Modellordner deines ComfyUI.':
      'Tested, freely licensed models, straight from the original source (Hugging Face), fixed version, checked by checksum after loading. They go into your ComfyUI model folders.',
    'vorhanden': 'present', 'fehlt': 'missing', 'angefangen': 'started', 'ComfyUI nicht angebunden': 'ComfyUI not connected',
    'kein Modellordner': 'no model folder', 'alles da': 'all there', 'Ziel:': 'Target:', 'Quelle': 'Source',
    'Lizenz akzeptieren und laden': 'Accept license and load', 'Download fehlgeschlagen': 'Download failed',
    'Bildmodell: die besten Vorlagen für 3D (Ansicht und Teilezahl wie verlangt), 4 Schritte': 'Image model: the best pictures for 3D (view and part counts as asked), 4 steps',
    'Freisteller: entfernt den Hintergrund, bevor TRELLIS ein Bild in 3D umsetzt': 'Cut-out: removes the background before TRELLIS turns a picture into 3D',
    'Bildmodell: Grundlage für SDXL-LoRAs (Stile, Ansichtsblätter); 25 Schritte': 'Image model: base for SDXL LoRAs (styles, view sheets); 25 steps',
    'Nutzung erlaubt, auch kommerziell, aber mit Verboten (Anhang A der Lizenz, z. B. Täuschung, Schaden an Personen). Die Beschränkungen gelten auch für weitergegebene Bilder.':
      'Use is allowed, also commercially, but with prohibitions (license attachment A, e.g. deception, harming people). The restrictions also apply to pictures you pass on.',
    'Erst ComfyUI anbinden (oder einrichten): die Dateien kommen in seine Modellordner.': 'Connect (or set up) ComfyUI first: the files go into its model folders.',
    // full mode: origins, folders, masks
    'Ordner': 'Folder', 'Neuer Ordner': 'New folder', 'Ein eigener, oberster Ordner': 'A folder of its own, at the top',
    'Wird ein eigener, oberster Ordner.': 'Becomes a folder of its own, at the top.',
    'Origin setzen': 'Set origin', 'Origin setzen → neuer Ordner': 'Set origin → new folder', 'Origin setzen → Unterordner': 'Set origin → subfolder',
    'Origin ausblenden': 'Hide origin', 'Origin einblenden': 'Show origin', 'Origin löschen': 'Delete origin',
    'Rechtsklick auf das Modell →': 'Right-click the model →', 'legt einen Ordner an. Die Ansicht dreht sich dann um diesen Punkt.': 'adds a folder. The view then turns around that point.',
    'Noch keine Ordner – Rechtsklick aufs Modell → Origin setzen.': 'No folders yet: right-click the model → Set origin.',
    'am Ordner legt eine Maske an (4 Punkte klicken). Ein Klick wählt eine Maske (Umschalt/Strg+Klick mehrere), Tab bearbeitet sie, Tab wieder zurück. Pfeil klappt auf und zu, das Auge blendet aus, Doppelklick auf den Namen benennt um.':
      'on a folder adds a mask (click 4 points). A click chooses a mask (Shift/Ctrl+click several), Tab edits it, Tab again goes back. The arrow folds, the eye hides, double-click on the name renames.',
    'Klick wählt, Umschalt/Strg+Klick dazu, Tab oder Doppelklick neben den Namen bearbeitet': 'Click chooses, Shift/Ctrl+click adds, Tab or a double-click beside the name edits',
    'leer – + legt eine Maske an': 'empty: + adds a mask', 'Hauptnetz': 'Main mesh', 'Hauptnetz ein- oder ausblenden': 'Show or hide the main mesh',
    'Hauptnetz-Deckkraft': 'Main mesh opacity', 'Hauptnetz-Farbe': 'Main mesh color', 'Farbe des Hauptnetzes beim Bearbeiten': 'Main mesh color while editing',
    'Grau': 'Grey', 'Dunkel': 'Dark', 'Ton': 'Clay', 'Licht': 'Light',
    'Neutrales Grau: Form und Maskenfarben gut lesbar': 'Neutral grey: shape and mask colors easy to read',
    'Dunkel: Netzlinien und helle Masken stechen heraus': 'Dark: mesh lines and bright masks stand out', 'Ton: wie beim Zuschauen': 'Clay: as in Watch mode',
    'Maske': 'Mask', 'Neue Maske': 'New mask', 'Neue Maske: 4 Punkte auf die Oberfläche klicken': 'New mask: click 4 points on the surface',
    'neue Maske: 4 Punkte klicken …': 'new mask: click 4 points …', '4 Punkte auf die Oberfläche klicken': 'Click 4 points on the surface',
    'Masken-Werkzeuge': 'Mask tools', 'Werkzeug-Optionen': 'Tool options',
    'Punkte': 'Points', 'Punkte (1)': 'Points (1)', 'Ringe': 'Rings', 'Ringe (2)': 'Rings (2)', 'Messer': 'Knife', 'Messer (3)': 'Knife (3)',
    'Glätten': 'Smooth', 'Glätten (4)': 'Smooth (4)', 'Loch füllen': 'Fill hole', 'Loch füllen (5)': 'Fill hole (5)',
    'Gerade': 'Straight', 'Modifier': 'Modifiers', 'Anwenden': 'Apply', 'Übernehmen': 'Apply', 'Kästchen „Gerade“': '“Straight” box',
    'Knick': 'Bend', 'Abweichung': 'Deviation', 'Seg.': 'seg.', 'Gerade: Vorschau': 'Straight: preview',
    'Bevel entfernt.': 'Bevel removed.', 'Kanten dieses Bevels markieren': 'Select the edges of this bevel',
    'Die Rundung wird echte Geometrie im Gitter': 'The rounding becomes real geometry of the cage',
    'Bevel entfernen, die Kanten werden wieder scharf': 'Remove the bevel, the edges become sharp again',
    'Keine. Kanten wählen, Strg+B: Bevel als Modifier (Strg+Umschalt+B: Bevel direkt auf der Form).': 'None. Select edges, Ctrl+B: bevel as a modifier (Ctrl+Shift+B: bevel directly on the form).',
    'Gerade aus: die Ebenen sind wieder organisch und liegen auf dem Modell.': 'Straight off: the planes are organic again and lie on the model.',
    'Spiegeln': 'Mirror', 'Rand fest': 'Keep border', 'Pole zeigen': 'Show poles', 'lose Punkte löschen': 'delete loose points',
    'Netz aufräumen': 'Clean up mesh', 'Netz erzeugen': 'Make mesh', 'Netz wird in Blender erzeugt …': 'Making the mesh in Blender …',
    'Für Blender': 'For Blender', 'Kante': 'Edge', 'Kante ab': 'Edge from', 'Punkte pro Ring': 'Points per ring', 'Punkte pro Ring (gerade Zahl)': 'Points per ring (even number)',
    'Rastet an andere Masken, eigene Punkte und Hilfslinien': 'Snaps to other masks, own points and guide lines',
    'Aktuellen Stand zeigen': 'Show current state',
    'In Blender liegt gerade kein Modell. Masken brauchen das Modell, auf dem sie liegen.': 'There is no model in Blender right now. Masks need the model they lie on.',
    'Objektmodus': 'Object Mode', 'Maske wählen': 'choose mask', 'Umschalt/Strg+Klick': 'Shift/Ctrl+click', 'dazu / ab': 'add / remove',
    'alle': 'all', 'Tab / Doppelklick': 'Tab / double-click', 'bearbeiten': 'edit', 'Doppelklick': 'Double-click',
    'Gewählte Masken': 'Chosen masks', 'Bearbeiten': 'Edit', 'Erst eine Maske anklicken, dann Tab.': 'Click a mask first, then Tab.',
    'Klick wählt, Umschalt/Strg+Klick dazu, Doppelklick oder Tab bearbeitet': 'Click chooses, Shift/Ctrl+click adds, double-click or Tab edits',
    'Alle gewählten Masken werden EIN Netz: eingerastete Punkte verschweißt, die Grenzen bleiben.': 'All chosen masks become ONE mesh: snapped points are welded, the borders stay.',
    'Positionsgleiche Punkte verbinden und doppelte oder entartete Flächen entfernen. Glätten separat mit Umschalt+Ziehen.': 'Merge coincident points and remove duplicate or degenerate faces. Smooth separately with Shift-drag.',
    'Baut die abgewandte Seite neu als Spiegelbild der Seite auf, die du gerade ansiehst': 'Rebuilds the far side as a mirror image of the side you are looking at',
    'Gegenseite angleichen': 'Match other side',
    'Unterteilt und auf die Form gelegt, als eigenes Objekt. Die Maske bleibt.': 'Subdivided and laid onto the shape, as an object of its own. The mask stays.',
    'Im Viewer erscheint es nach „Fertig“.': 'It shows up in the viewer after “Done”.',
    'Ein Klick auf eine Kante schneidet den ganzen Ring': 'Clicking an edge cuts the whole ring', 'Linie beginnen / Kante = Ring schneiden': 'Start a line / edge = cut ring',
    'Strich quer über Arm, Bein oder Finger': 'Stroke across an arm, leg or finger', 'zwei Striche ergeben eine Röhre': 'two strokes make a tube',
    'erster Ring steht, jetzt den nächsten': 'first ring placed, now the next', 'Auf den Rand eines Lochs klicken': 'Click the border of a hole',
    'Auf den Rand eines Lochs klicken (eine Kante ohne Nachbarfläche).': 'Click the border of a hole (an edge without a neighboring face).',
    'auf einen Lochrand: Loch füllen': 'on a hole border: fill hole', 'Rahmen: auswählen': 'Box: select', 'auswählen': 'select', 'abwählen': 'deselect',
    'nichts wählen': 'select nothing', 'glätten': 'smooth', 'verschieben (bleibt auf der Form)': 'move (stays on the shape)',
    'entlang der Kanten gleiten': 'slide along the edges', 'neue Kante ziehen': 'drag out a new edge', 'zusammenführen': 'merge',
    'zurück zu Punkte': 'back to Points', 'letzten zurück': 'undo last', 'weg von der Mitte = größer': 'away from the center = larger', 'Rücktaste': 'Backspace',
    // mask editor status bar (keys and what they do) and mask counters
    'Klick': 'Click', 'Ziehen': 'Drag', 'Malen': 'Paint', 'Maus': 'Mouse', 'Mitte': 'Middle mouse', 'Rad': 'Wheel',
    'Umschalt+Klick': 'Shift+click', 'Umschalt+Ziehen': 'Shift+drag', 'Umschalt+Malen': 'Shift+paint', 'Alt+Klick': 'Alt+click',
    'Strg+Klick': 'Ctrl+click', 'Strg+R': 'Ctrl+R', 'Strg+Umschalt+Z': 'Ctrl+Shift+Z', 'Klick / Enter': 'Click / Enter',
    'Rechtsklick / Esc': 'Right-click / Esc', 'gesetzten Punkt verschieben': 'move the placed point', 'abbrechen': 'cancel',
    'fertig': 'done', 'weiterer Punkt': 'next point', 'Linie zeichnen': 'draw a line', 'gerades Stück': 'straight piece', 'gerade Linie': 'straight line', 'schneiden': 'cut', 'skalieren': 'scale',
    'Randkante herausziehen': 'drag out border edge', 'bis zur Maus': 'up to the mouse', 'verbinden': 'connect',
    'verschieben (G G gleiten)': 'move (G G slides)', 'dazu': 'add', 'Punkt / Randkante': 'point / border edge',
    'Strg+Umschalt+Klick': 'Ctrl+Shift+click', 'kürzesten Pfad zum Ziel wählen': 'select shortest path to target',
    'Kein zusammenhängender Pfad zum Ziel.': 'No connected path to the target.',
    'Kantenschleife': 'edge loop', 'Ring-Schnitt': 'ring cut', 'wiederherstellen': 'redo',
    'Keine Vierecke': 'Non-quads', 'Ohne Spiegelpartner': 'Without mirror partner', 'an': 'on',
    'Abgebrochen.': 'Cancelled.', 'Schnitt abgebrochen.': 'Cut cancelled.', 'Verbunden.': 'Connected.', 'Nichts wiederherzustellen.': 'Nothing to redo.',
    'Alle Masken wieder sichtbar.': 'All masks visible again.', 'Nur diese Maske sichtbar. Alt+H zeigt alle wieder.': 'Only this mask visible. Alt+H shows all again.',
    'Röntgen an: Auch verdeckte Punkte, Kanten und Flächen sind wählbar. Flächen am Mittelpunkt wählen.': 'X-ray on: select hidden vertices, edges and faces. Click a face center to select it.', 'Röntgen aus.': 'X-ray off.',
    'Entlang der Kanten verschoben.': 'Moved along the edges.', 'Zusammengeführt (auf der Mitte).': 'Merged (at the center).',
    'Alt+Klick auf eine Kante wählt ihre Kantenschleife.': 'Alt+click on an edge selects its edge loop.',
    'Erst Punkte auswählen (Klick, Umschalt+Klick, A, B, C, L, Alt+Klick).': 'Select points first (click, Shift+click, A, B, C, L, Alt+click).',
    'Erst Punkte auswählen oder mit der Maus auf einen Punkt zeigen.': 'Select points first, or point at a point with the mouse.',
    'E zieht eine Randkante heraus: genau zwei benachbarte Randpunkte wählen.': 'E drags out a border edge: select exactly two neighboring border points.',
    'Strg+Klick zieht die gewählte Randkante bis zur Maus: erst zwei benachbarte Randpunkte wählen.': 'Ctrl+click drags the selected border edge to the mouse: select two neighboring border points first.',
    'Neues Viereck bis zur Maus. Weiter mit Strg+Klick.': 'New quad up to the mouse. Continue with Ctrl+click.',
    'Nur Randkanten lassen sich nach außen ziehen.': 'Only border edges can be dragged outward.', 'Die gewählten Punkte bilden keine Randkante.': 'The selected points do not form a border edge.',
    'J verbindet genau zwei Punkte derselben Fläche.': 'J connects exactly two points of the same face.', 'J verbindet zwei gewählte Punkte derselben Fläche.': 'J connects two selected points of the same face.',
    'Die beiden Punkte liegen nicht auf derselben Fläche (oder sind schon verbunden).': 'The two points are not on the same face (or are already connected).',
    'Die Linie kreuzt keine Fläche, nichts geschnitten.': 'The line crosses no face, nothing cut.', 'Hier läuft kein Viereck-Ring weiter.': 'No quad ring continues here.',
    'Für einen Ring-Schnitt auf eine Kante klicken, nicht auf einen Punkt (Messer-Werkzeug oder Strg+Klick).': 'For a ring cut, click an edge, not a point (knife tool or Ctrl+click).',
    'Strg+R: mit der Maus auf eine Kante zeigen, dann Strg+R.': 'Ctrl+R: point at an edge with the mouse, then Ctrl+R.',
    'F: mit der Maus auf den Rand eines Lochs zeigen.': 'F: point at the border of a hole with the mouse.', 'L: mit der Maus auf ein Stück der Maske zeigen.': 'L: point at a piece of the mask with the mouse.',
    'Das ist der Außenrand der Maske, kein Loch.': 'That is the outer border of the mask, not a hole.', 'Dieser Rand ist nicht geschlossen, da gibt es kein Loch zu füllen.': 'This border is not closed, there is no hole to fill.',
    'Den Strich quer über die Gliedmaße ziehen (von Rand zu Rand).': 'Draw the stroke across the limb (from edge to edge).',
    'Kein geschlossener Querschnitt unter dem Strich gefunden. Quer über Arm, Bein oder Finger ziehen.': 'No closed cross-section found under the stroke. Draw across an arm, leg or finger.',
    'Erster Ring gesetzt. Jetzt einen zweiten Strich quer über die Gliedmaße ziehen.': 'First ring placed. Now draw a second stroke across the limb.',
    'Erster Ring gesetzt. Noch einen Strich, dann entsteht die Röhre.': 'First ring placed. One more stroke and the tube is made.',
    'Das Viereck liegt über der Mitte, darum ohne Spiegelbild angelegt.': 'The quad lies across the center, so it was added without a mirror image.',
    '(liegt über der Mitte: ohne Spiegelbild)': '(across the center: no mirror image)', '(gelbe Punkte zeigen, wo)': '(yellow points show where)',
    'Achtung: Dieser Schritt konnte die Gegenseite nicht mitändern (dort ist das Netz anders).': 'Note: this step could not change the other side as well (the mesh is different there).',
    'Spiegelbild übersprungen: die andere Seite hat dort ein anderes Netz.': 'Mirror skipped: the other side has a different mesh there.',
    'Aufräumen fehlgeschlagen:': 'Clean-up failed:', 'Wird Unterordner': 'Becomes a subfolder',
    // server version labels and job messages
    'Neues Projekt (leere Szene)': 'New project (empty scene)', 'Python-Skript': 'Python script', 'Starte': 'Starting', 'Warte auf freie GPU': 'Waiting for the GPU',
    'Richte Vorderseite aus': 'Turning the front forward',
    'Keine offenen Anmerkungen. Klicke im Viewport auf „Anmerkung“.': 'No open notes. Click “Note” in the viewport.',
    'Lizenz': 'License', '· Lizenz': '· License', '3D-Generator': '3D generator', 'Arbeitsbereich': 'Workspace', 'Ausblenden': 'Hide',
    'Darstellung': 'Display', 'Geschwindigkeit': 'Speed', 'Modus': 'Mode', 'Zeitleiste': 'Timeline', 'Umbenennen': 'Rename',
    'Alle Zwischenschritte': 'All in-between steps', 'Analysieren': 'Analyze', 'Anlegen': 'Add', 'Drehen': 'Turn', 'Dreiecke': 'Triangles',
    'Entfernen': 'Remove', 'Full Mode:': 'Full mode:', 'Linke Maus malt.': 'Left mouse paints.', 'MCP-Endpunkt:': 'MCP endpoint:',
    'Name des Ordners': 'Folder name', 'Noch leer.': 'Still empty.', 'Ordnen': 'Tidy up', 'Speichern': 'Save', 'fest': 'fixed',
    'Vom Agenten': 'By the agent', 'Von dir': 'By you', 'unbekannt': 'unknown', 'siehe Modellkarte': 'see model card',
    'vorne': 'front', 'hinten': 'back', 'links': 'left', 'rechts': 'right', 'oben': 'top', 'unten': 'bottom', 'Seite': 'side',
    'Noch keine Checkpoints.': 'No checkpoints yet.', 'z. B. Hier tiefer ausarbeiten': 'e.g. work out more detail here',
    // names and texts that come from the server
    'TRELLIS (lokal, Form mit Farbe)': 'TRELLIS (local, shape with colors)', 'TripoSG (lokal, detaillierte Form)': 'TripoSG (local, detailed shape)',
    'TripoSR (lokal)': 'TripoSR (local)', 'BiRefNet (Freisteller)': 'BiRefNet (cut-out)', 'Ollama-Sprachmodelle': 'Ollama language models',
    'SDXL-Bildmodell': 'SDXL image model', 'Standard': 'Standard', 'FLUX.2 klein Base': 'FLUX.2 klein Base',
    'ComfyUI läuft direkt unter Windows auf diesem PC': 'ComfyUI runs directly on Windows on this PC',
    'von Hand gesetzt (comfy_host in imaging.json)': 'set by hand (comfy_host in imaging.json)',
    'localhostForwarding=false in .wslconfig: Chisel nutzt die Adresse der WSL-VM (nur dieser PC)':
      'localhostForwarding=false in .wslconfig: Chisel uses the address of the WSL VM (this PC only)',
    // object list
    'Du': 'You', 'Meilensteine': 'Milestones', 'Alle Schritte': 'All steps', 'Anzeigen': 'Show', 'Verbergen': 'Hide',
    'Ansicht der Versionen': 'Version view', 'Aktueller Stand in Blender': 'Current state in Blender',
    'Nur im Viewer ausblenden': 'Hide in the viewer only', 'Wieder einblenden': 'Show again',
    'Aus dem aktuellen Stand löschen (neuer Schritt)': 'Delete from the current state (new step)',
    'gelöscht': 'deleted', 'angelegt': 'added',
    'Objekte': 'Objects', 'Keine Objekte in dieser Version.': 'No objects in this version.',
    'Klick: Ansicht auf dieses Objekt': 'Click: focus the view on this object',
    'Löschen geht nur im aktuellen Schritt (●) und nicht im Full-Modus.':
      'Deleting works only in the current step (●) and not in Full mode.',
    'Szene': 'Scene', 'Verlauf': 'History', 'In Blender laden': 'Load in Blender',
    'Hilfslinie': 'Guide line', 'Hilfslinien': 'Guide lines', 'Neue Hilfslinie': 'New guide line',
    'Hilfslinie (L)': 'Guide line (L)', 'Hilfslinien-Optionen': 'Guide line options', 'Verlauf der Linie': 'Line course',
    'Auf Fläche': 'On surface', 'Frei im Raum': 'Free in space', 'Spiegeln X': 'Mirror X', 'global': 'global',
    'Liegt wie ein Lineal auf den höchsten Stellen der Form und überbrückt Dellen': 'Rests like a ruler on the highest spots of the form and bridges dents',
    'Gerade durch den Raum, wenn die Oberfläche dort falsch ist': 'Straight through space where the surface is wrong',
    'L / Esc': 'L / Esc', 'Punkt': 'point', 'Kurve': 'curve', 'Umschalt': 'Shift', 'Klick auf Start': 'Click on start',
    'schließen': 'close', 'Enter': 'Enter', 'neue Linie': 'new line', 'Punkt ziehen': 'Drag point', 'verschieben': 'move',
    'Rechtsklick': 'Right click', 'Punkt löschen': 'delete point', 'Entf': 'Del', 'Linie löschen': 'delete line',
    'Werkzeug aus': 'tool off', 'L oder + zeichnet eine Linie auf das Modell': 'L or + draws a line on the model',
    'Entsperren': 'Unlock', 'Sperren (nicht verschiebbar)': 'Lock (cannot be moved)',
    'Alle Hilfslinien einblenden': 'Show all guide lines', 'Alle Hilfslinien ausblenden': 'Hide all guide lines',
    'Hilfslinien aufklappen': 'Expand guide lines', 'Hilfslinien zuklappen': 'Collapse guide lines',
    'Neue Hilfslinie zeichnen (L)': 'Draw a new guide line (L)',
    'Weniger Punkte geht nicht. Entf löscht die ganze Linie.': 'Cannot go below this. Del deletes the whole line.',
    'Eine Linie braucht mindestens zwei Punkte.': 'A line needs at least two points.',
    'Klick auf Punkt': 'Click on point', 'wählen': 'choose', 'verschieben, dann X Y Z': 'move, then X Y Z',
    'Strg+Klick auf Punkt': 'Ctrl+click on point', 'Linie dort beginnen': 'start a line there',
    'Endpunkt verbinden': 'connect endpoint', 'Verschiebung zurücknehmen': 'undo move',
    'Kein Treffer auf dem Modell: dort setzt der Klick keinen Punkt.': 'Missed the model: no point set there.',
    'Weniger Punkte geht nicht. Entf ohne gewählten Punkt löscht die ganze Linie.': 'Cannot go below this. Del without a chosen point deletes the whole line.',
    'Die Linie ist gesperrt.': 'The line is locked.', 'Für einen genauen Weg zuerst X, Y oder Z drücken.': 'For an exact distance press X, Y or Z first.',
    'G verschiebt den Punkt, danach X, Y oder Z für eine Achse und eine Zahl für den genauen Weg in m.':
      'G moves the point, then X, Y or Z for an axis and a number for the exact distance in m.',
    'Linie': 'Line', 'Winkel': 'Angles', 'Farbe': 'Colour', 'Eigene Farbe': 'Own colour', 'Name der Linie': 'Line name',
    'Geschlossen': 'Closed', 'Gesperrt': 'Locked', 'Stück': 'Piece', 'Neigung': 'Tilt', 'Richtung': 'Direction',
    'Einrasten:': 'Snap:', 'Winkel zum Einrasten in Grad': 'Snap angle in degrees', 'Winkel zum Einrasten in Grad (1 bis 90)': 'Snap angle in degrees (1 to 90)',
    'Ein Stück rastet bei Vielfachen dieses Winkels ein (Neigung und Richtung, Blender-Achsen)': 'A piece snaps at multiples of this angle (tilt and direction, Blender axes)',
    'Ein Punkt rastet auf andere Punkte von Hilfslinien ein, zum Verbinden': 'A point snaps onto other guide line points, to join lines',
    'Länge': 'Length', 'Achse': 'Axis', 'X Y Z': 'X Y Z', 'Raster mit Umschalt': 'Grid with Shift',
    'Neigung: 0° waagerecht, 90° senkrecht. Richtung von oben: 0° = +X, 90° = +Y. Ändern verschiebt den zweiten Punkt, die Länge bleibt.':
      'Tilt: 0° level, 90° vertical. Direction from the top: 0° = +X, 90° = +Y. A change moves the second point, the length stays.',
    'An den Rand klappen': 'Fold to the edge', 'Eingeklappte Karten': 'Folded cards',
  };

  const snapEn = (s) => (s ? s.replace(' · eingerastet ', ' · snapped ')
    .replace(/auf Punkt (\d+) von „(.+)“( gespiegelt)?$/, (m, n, g, mi) => `to point ${n} of “${g}”${mi ? ' (mirrored)' : ''}`)
    .replace(/auf Punkt (\d+)$/, 'to point $1')
    .replace('senkrecht', 'upright').replace('waagerecht', 'level').replace('Neigung', 'tilt').replace('Richtung', 'direction') : '');
  const PATTERNS = [
    [/^Blender-Synchronisierung fehlgeschlagen\. ([\s\S]*)$/, (_, detail) => 'Blender sync failed. ' + tr(detail)],
    [/^Projektstand in Chisel gespeichert\. Blender-Synchronisierung fehlgeschlagen\. ([\s\S]*)$/, (_, detail) =>
      'Project state saved in Chisel. Blender sync failed. ' + tr(detail)],
    [/^Laufwerk ([A-Z]):$/, 'Drive $1:'], [/^Öffne (.+) …$/, 'Opening $1 …'], [/^Ordner nicht lesbar: (.+)$/, 'Folder not readable: $1'],
    [/^Geöffnet: (.+) → Projekt „(.+)“$/, 'Opened: $1 → project “$2”'],
    [/^(\d+) × (\d+) quer$/, '$1 × $2 landscape'], [/^(\d+) × (\d+) hoch$/, '$1 × $2 portrait'],
    [/^(\d+) Meilensteine? · (\d+) Checkpoints?$/, (m, a, b) => `${a} milestone${a === '1' ? '' : 's'} · ${b} checkpoint${b === '1' ? '' : 's'}`],
    [/^([\d.,]+)×$/, (m, a) => `${a.replace(',', '.')}×`],
    [/^↳ abgezweigt von (v\d{4})$/, '↳ branched from $1'],
    [/^(Rechts|Links|Hinten|Vorne|Oben|Unten) \((.+)\)$/, (m, a, b) => `${tr(a)} (${b})`],
    [/^(Vom Agenten|Von dir) · ([\s\S]*)$/, (m, a, b) => `${tr(a)} · ${b}`],
    [/^(v\d{4}) · ([\s\S]+)$/, (m, v, l) => `${v} · ${tr(l)}`], [/^(v\d{4}): ([\s\S]+)$/, (m, v, l) => `${v}: ${tr(l)}`],
    [/^(r\d{4}) · (.+)$/, (m, r, v) => `${r} · ${tr(v)}`], [/^siehe Modellkarte · (.+)$/, 'see model card · $1'],
    [/^unbekannt · passt nicht zum Modell$/, 'unknown · does not match the model'],
    [/^(.+) umbenennen$/, 'Rename $1'],
    [/^([\s\S]*?)\s+· Lizenz$/, (m, a) => `${a.replace(/\(fehlen /, '(missing ')} · License`],
    [/^(.+) \(wenige Schritte\)$/, '$1 (few steps)'], [/^(.+) \((\d+) Schritte\)$/, '$1 ($2 steps)'],
    [/^ComfyUI läuft in WSL \((\w+)\); WSL leitet 127\.0\.0\.1 an Windows weiter$/, 'ComfyUI runs in WSL ($1); WSL forwards 127.0.0.1 to Windows'],
    [/^([^\n]*)\nAdresse: (\S*)\n([\s\S]*)$/, (m, dir, url, why) => `${dir}\nAddress: ${url}\n${tr(why)}`],
    [/^(.+) · passt nicht zum Modell$/, '$1 · does not match the model'],
    [/^([\d.,]+) Flächen freigegeben$/, '$1 faces released'],
    [/^(\d+) Punkte gelöscht\.$/, '$1 points deleted.'], [/^(\d+) Punkte zusammengeführt\.$/, '$1 points merged.'],
    [/^(\d+) Kanten ausgewählt\.$/, '$1 edges selected.'], [/^(\d+) Kanten abgewählt\.$/, '$1 edges deselected.'],
    [/^(\d+) Flächen ausgewählt\.$/, '$1 faces selected.'], [/^(\d+) Flächen abgewählt\.$/, '$1 faces deselected.'],
    [/^(\d+) Punkte ausgewählt\.$/, '$1 points selected.'], [/^(\d+) Punkte abgewählt\.$/, '$1 points deselected.'],
    [/^([\d.,]+) Flächen$/, '$1 faces'], [/^(\d+) nicht vorhanden$/, '$1 missing'], [/^(\d+) Masken?$/, '$1 mask(s)'],
    [/^(\d+) Unterordnern? ?(·?)$/, '$1 subfolder(s) $2'], [/^(\d+) gewählt$/, '$1 selected'],
    [/^(\d+) Punkte ohne Spiegelpartner\. „Gegenseite angleichen“ baut sie neu auf\.$/, '$1 points without a mirror partner. “Match other side” rebuilds them.'],
    [/^\+ (\d+) Schritte$/, '+ $1 steps'], [/^− (\d+) Schritte$/, '− $1 steps'],
    [/^Anmerkung (\d+): ([\s\S]*)$/, 'Note $1: $2'], [/^Ansicht (\S+) \((.+)\)$/, (m, a, b) => `View ${tr(a)} (${b})`],
    [/^Bild (i\d{4}) löschen\? Das lässt sich nicht rückgängig machen\.$/, 'Delete picture $1? This cannot be undone.'],
    [/^Dafür (\d+) Punkte auswählen \(Klick, Umschalt\+Klick, A, B, C, L, Alt\+Klick\)\.$/, 'Select $1 points for this (click, Shift+click, A, B, C, L, Alt+click).'],
    [/^Ebene (\d+)$/, 'Layer $1'], [/^Ebene (Layer \d+)$/, '$1'], [/^Ebene (Layer \d+) löschen$/, 'Delete $1'],
    [/^Ebene „(.+)“ gelöscht$/, 'Layer “$1” deleted'],
    [/^Ebene „(.+)“ mit ([\d.,]+) Flächen löschen\?$/, 'Delete layer “$1” with $2 faces?'], [/^Ebene (.+) löschen$/, 'Delete layer $1'], [/^Ebene (.+)$/, 'Layer $1'],
    [/^Embedding (.+) an oder aus$/, 'Turn embedding $1 on or off'], [/^LoRA (.+) an oder aus$/, 'Turn LoRA $1 on or off'], [/^Stärke (.+)$/, 'Strength $1'],
    [/^Triggerwörter für (.+) bearbeiten$/, 'Edit trigger words for $1'], [/^Triggerwörter für (.+), mit Komma getrennt$/, 'Trigger words for $1, separated by commas'],
    [/^Auf Civitai öffnen: (.*)$/, 'Open on Civitai: $1'],
    [/^Trigger abgeglichen: (\d+) auf Civitai gefunden(, (\d+) nicht dort)?(, (\d+) fehlgeschlagen \(([\s\S]*)\))?\.$/,
      (m, f, _a, n, _b, x, why) => `Triggers compared: ${f} found on Civitai${n ? `, ${n} not there` : ''}${x ? `, ${x} failed (${why})` : ''}.`],
    [/^Erzeugtes Bild \((.+?)\): ([\s\S]*)$/, 'Generated picture ($1): $2'],
    [/^Farbe der Maske „(.+)“$/, 'Color of mask “$1”'], [/^Farbe von (.+)$/, 'Color of $1'],
    [/^Gegenseite neu als Spiegelbild der (linken|rechten) Modellseite aufgebaut([\s\S]*)$/, (m, s, rest) =>
      `Other side rebuilt as a mirror image of the ${s === 'linken' ? 'left' : 'right'} side of the model` + rest
        .replace(/\((\d+) Punkte ohne Partner vorher\)/, '($1 points without a partner before)')
        .replace(/(\d+) Flächen über der Mitte ließen sich nicht zuordnen und fielen weg\./, '$1 faces across the center could not be matched and were dropped.')
        .replace('Strg+Z nimmt es zurück.', 'Ctrl+Z undoes it.')],
    [/^Skalieren: ([\d.,]+)×$/, 'Scale: $1×'],
    [/^Geschnitten: (\d+) Flächen geteilt\.$/, 'Cut: $1 faces split.'], [/^Ring geschnitten: (\d+) Flächen geteilt\.$/, 'Ring cut: $1 faces split.'],
    [/^Gespeichert als (v\d{4}): ([\s\S]*?)\. Der Agent findet die Ebenen mit parts_list\.$/, (m, v, l) => `Saved as ${v}: ${tr(l)}. The agent finds the layers with parts_list.`],
    [/^Kante Ø ([\d.,]+) mm, höchstens ([\d.,]+) mm neben der Form\.$/, 'Edge Ø $1 mm, at most $2 mm off the shape.'],
    [/^Loch gefüllt: (\d+) Flächen \(gespiegelt auf beiden Seiten\)\.$/, 'Hole filled: $1 faces (mirrored on both sides).'], [/^Loch gefüllt: (\d+) Flächen\.$/, 'Hole filled: $1 faces.'],
    [/^Maske „(.+)“ ausblenden$/, 'Hide mask “$1”'], [/^Maske „(.+)“ einblenden$/, 'Show mask “$1”'], [/^Maske „(.+)“ umbenennen$/, 'Rename mask “$1”'],
    [/^Maske „(.+)“ löschen\? Das Objekt in Blender wird mit entfernt\.$/, 'Delete mask “$1”? Its object in Blender is removed too.'], [/^Maske „(.+)“ löschen$/, 'Delete mask “$1”'],
    [/^Maske „(.+)“ löschen\? Die Objekte in Blender werden mit entfernt\.$/, 'Delete mask “$1”? Its object in Blender is removed too.'],
    [/^(\d+) Masken \((.+)\) löschen\? Die Objekte in Blender werden mit entfernt\.$/, 'Delete $1 masks ($2)? Their objects in Blender are removed too.'],
    [/^Du siehst (v\d+), Blender ist bei (v\d+)\. Masken gehören zum aktuellen Stand\.$/, 'You are looking at $1, Blender is at $2. Masks belong to the current state.'],
    [/^„(.+)“ gewählt$/, '“$1” chosen'], [/^(\d+) Masken gewählt, aktiv: „(.+)“$/, '$1 masks chosen, active: “$2”'], [/^(\d+) Masken gewählt$/, '$1 masks chosen'],
    [/^„(.+)“ in Blender \(Sammlung „Chisel Netze“\): ([\d.,]+) Flächen aus (\d+) Masken?\.(.*)$/, '“$1” in Blender (collection “Chisel Netze”): $2 faces from $3 mask(s).$4'],
    [/^ ?(\d+) Randpunkte liegen dicht an einer Nachbarmaske, sind aber nicht eingerastet\.$/, ' $1 border points lie close to a neighbouring mask but are not snapped.'],
    [/^Neue Maske in „(.+)“$/, 'New mask in “$1”'], [/^Neuer Unterordner im rechts gewählten Ordner „(.+)“$/, 'New subfolder in the folder selected on the right, “$1”'],
    [/^Ordner „(.+)“ ausblenden$/, 'Hide folder “$1”'], [/^Ordner „(.+)“ einblenden$/, 'Show folder “$1”'], [/^Ordner „(.+)“ umbenennen$/, 'Rename folder “$1”'],
    [/^Ordner „(.+)“ löschen$/, 'Delete folder “$1”'],
    [/^Ordner „(.+?)“([\s\S]*) löschen\?$/, (m, n, rest) => `Delete folder “${n}”${rest.replace(/ und /g, ' and ').replace(/Unterordnern?/g, 'subfolder(s)').replace(/Masken?/g, 'mask(s)')}?`],
    [/^Projekt gewechselt: jetzt „(.+?)“([\s\S]*)\. Versionen und Szene gehören zu diesem Projekt\.$/, (m, n, rest) => `Project switched: now “${n}”${rest.replace('vorher', 'before').replace(/„/g, '“')}. Versions and scene belong to this project.`],
    [/^Punkt setzen \((\d+)\/4\)$/, 'Set point ($1/4)'],
    [/^Referenz (r\d{4}) groß öffnen$/, 'Open reference $1 large'], [/^Referenz (r\d{4}) löschen$/, 'Delete reference $1'], [/^Referenz (r\d{4})$/, 'Reference $1'],
    [/^Ring angesetzt: (\d+) Vierecke( \(gespiegelt\))?\. Weitere Striche setzen die Röhre fort, Esc beendet\.$/, (m, n, g) => `Ring added: ${n} quads${g ? ' (mirrored)' : ''}. More strokes continue the tube, Esc ends.`],
    [/^Windows \((.+)\)$/, 'Windows ($1)'], [/^Wird Unterordner von „(.+)“\.$/, 'Becomes a subfolder of “$1”.'],
    [/^„(.+)“ angelegt\. Doppelklick in der Liste benennt um\.$/, '“$1” added. Double-click in the list to rename.'],
    [/^„(.+)“ als Röhre aus (\d+) Vierecken angelegt([\s\S]*?)\. Weitere Striche setzen die Röhre fort\.$/, '“$1” added as a tube of $2 quads$3. More strokes continue the tube.'],
    [/^„(.+)“ in Blender \(Sammlung „Chisel Netze“\): ([\d.,]+) Flächen, davon ([\d.,]+) Vierecke,$/, '“$1” in Blender (collection “Chisel Netze”): $2 faces, $3 of them quads,'],
    [/^Aufgeräumt: ([\s\S]*)$/, (m, rest) => 'Cleaned up: ' + rest.replace('nichts zu tun', 'nothing to do').replace(/(\d+)× verbunden/g, '$1× connected')
      .replace(/(\d+) Schnitte weitergeführt/g, '$1 cuts continued').replace(/(\d+) lose Punkte gelöscht/g, '$1 loose points deleted').replace('Nicht-Vierecke', 'non-quads')
      .replace('(gelbe Punkte zeigen, wo)', '(yellow points show where)').replace('Strg+Z nimmt alles zurück.', 'Ctrl+Z undoes all of it.')],
    [/^(.+): ([\d.,]+) Flächen gefüllt$/, (m, l, n) => `${tr(l)}: ${n} faces filled`], [/^(.+): ([\d.,]+) Flächen$/, (m, l, n) => `${tr(l)}: ${n} faces`],
    [/^(\d+) ausgeblendet$/, '$1 hidden'], [/^(\d+) Schritte (zuklappen|aufklappen)$/, (m, n, a) => `${a === 'zuklappen' ? 'Collapse' : 'Expand'} ${n} steps`],
    [/^(\d+) Schritte$/, '$1 steps'], [/^Objekte von (v\d{4}) ausblenden$/, 'Hide objects of $1'], [/^Objekte von (v\d{4}) einblenden$/, 'Show objects of $1'],
    [/^Objekte von (v\d{4}) löschen$/, 'Delete objects of $1'],
    [/^Objekt „(.+)“ ausblenden$/, 'Hide object “$1”'], [/^Objekt „(.+)“ einblenden$/, 'Show object “$1”'], [/^Objekt „(.+)“ löschen$/, 'Delete object “$1”'],
    [/^G · (?:Punkt (\d+)|Ganze Linie)( · Achse [XYZ])?( · .+ m)? · Weg ([\d.]+) m( · eingerastet .+)?$/, (m, n, ax, num, w, sn) => `G · ${n ? 'Point ' + n : 'Whole line'}${ax ? ax.replace('Achse', 'Axis') : ''}${num || ''} · distance ${w} m${snapEn(sn)}`],
    [/^([XYZ]) von Punkt (\d+)$/, '$1 of point $2'], [/^Punkt (\d+)$/, 'Point $1'],
    [/^Raster (\d+)°$/, 'grid $1°'], [/^Achse ([XYZ])$/, 'Axis $1'], [/^Farbe (#[0-9A-Fa-f]{6})$/, 'Colour $1'],
    [/^(Achse [XYZ] · )?Neigung (.+) · Richtung (.+) · ([\d.]+) m( · eingerastet .+)?$/, (m, ax, t, d, l, sn) => `${ax ? ax.replace('Achse', 'Axis') : ''}tilt ${t} · direction ${d} · ${l} m${snapEn(sn)}`],
    [/^Entlang der ([XYZ])-Achse ausrichten$/, 'Align along the $1 axis'], [/^(Neigung|Richtung) von Stück (\d+)$/, (m, w, n) => `${w === 'Neigung' ? 'Tilt' : 'Direction'} of piece ${n}`],
    [/^(\d+) (Linie|Linien) · global$/, (m, n) => `${n} ${n === '1' ? 'line' : 'lines'} · global`], [/^(\d+) · global$/, '$1 · global'],
    [/^Hilfslinie „(.+)“ ausblenden$/, 'Hide guide line “$1”'], [/^Hilfslinie „(.+)“ einblenden$/, 'Show guide line “$1”'],
    [/^Hilfslinie „(.+)“ löschen\?$/, 'Delete guide line “$1”?'], [/^Hilfslinie „(.+)“ löschen$/, 'Delete guide line “$1”'],
    [/^(.+): (\d+) Punkte(, frei im Raum)?(, gespiegelt)?$/, (m, n, c, f, g) => `${n}: ${c} points${f ? ', free in space' : ''}${g ? ', mirrored' : ''}`],
    [/^(.+) an den Rand klappen$/, (m, l) => `Fold ${tr(l)} to the edge`],
    [/^(.+) einblenden$/, (m, l) => `Show ${tr(l)}`], [/^(.+) ausblenden$/, (m, l) => `Hide ${tr(l)}`],
    [/^(nicht angebunden|rechnet|ComfyUI läuft|bereit) · (.+)$/, (m, a, b) => `${tr(a)} · ${tr(b)}`],
    // version labels of projects made before 0.39 (the server wrote them in German)
    [/^Gruppe (.+) gelöscht$/, 'Group $1 deleted'], [/^(.+) aus Daten angelegt$/, '$1 made from data'], [/^(.+) angelegt$/, '$1 added'],
    [/^(.+) verändert$/, '$1 changed'], [/^(.+) aus Profil$/, '$1 from profile'], [/^(.+) auf (.+) verteilt$/, '$1 scattered on $2'],
    [/^(.+) auf (.+) gesetzt$/, '$1 placed on $2'], [/^(.+) an (.+) eingepasst$/, '$1 fitted to $2'], [/^(.+) mit (.+) verschmolzen$/, '$1 merged with $2'],
    [/^(.+) an (.+) gehängt$/, '$1 attached to $2'], [/^(.+) geriggt$/, '$1 rigged'], [/^Laufanimation (.+)$/, 'Walk cycle $1'],
    [/^Textur auf (.+) projiziert$/, 'Texture projected onto $1'], [/^(.+) bemalt \((\d+) Bereiche\)$/, '$1 painted ($2 regions)'],
    [/^Textur von (.+) eingebrannt$/, 'Texture of $1 baked'], [/^Teile von (.+) erkannt$/, 'Parts of $1 found'],
    [/^Stelle neu bemalt \((.+)\)$/, 'Spot repainted ($1)'], [/^Netz aus Maske (.+)$/, 'Mesh from mask $1'], [/^Eingeblendet: (.+)$/, 'Shown: $1'],
    [/^Lokal neu vernetzt: (.+)$/, 'Local remesh: $1'], [/^Normal-Map: (.+)$/, 'Normal map: $1'], [/^Retopologie: (.+)$/, 'Retopology: $1'],
    [/^Boolean \((\w+)\) an (.+)$/, 'Boolean ($1) on $2'], [/^Sculpt (\w+) an (.+)$/, 'Sculpt $1 on $2'], [/^Material an (.+)$/, 'Material on $1'],
    [/^([a-z_]+(?:, [a-z_]+)*) an (.+)$/, '$1 on $2'], [/^([\s\S]+) \(teilweise\)$/, (m, a) => `${tr(a)} (partly)`],
    [/^Bearbeitung durch Nutzer$/, 'Edited by you'], [/^Manuell gespeichert$/, 'Saved by hand'], [/^Markierungen entfernt$/, 'Marks removed'],
    [/^(.+) gelöscht$/, '$1 deleted'], [/^Generiert: ([\s\S]+)$/, 'Generated: $1'], [/^Teile markiert: ([\s\S]+)$/, 'Parts marked: $1'],
    [/^Teile erkannt: ([\s\S]+)$/, 'Parts found: $1'], [/^(.+) kopiert$/, '$1 copied'], [/^Ausgeblendet: (.+)$/, 'Hidden: $1'],
    [/^Schritt (\d+)\/(\d+)([\s\S]*)$/, (m, a, b, rest) => `Step ${a}/${b}${rest.replace('RAM frei', 'free RAM')}`],
    [/^Starte ComfyUI([\s\S]*)$/, 'Starting ComfyUI$1'],
    [/^„(.+)“ löschen\? Es entsteht ein neuer Schritt\. Über den vorigen Schritt kommt es zurück\.$/, 'Delete “$1”? This makes a new step. The step before brings it back.'],
    [/^([\s\S]*?) \((\d+) Schritte\)([\s\S]*)$/, (m, a, n, b) => `${a.replace(/Entwurf|Normal|Hoch/g, (q) => tr(q))} (${n} steps)${b}`],
  ];

  // The other direction: the server speaks English (agents read it too). In German these messages, names and
  // version labels are turned back into German.
  const DE_EXACT = {
    'The line needs a name.': 'Die Linie braucht einen Namen.',
    'A closed line needs at least 3 points.': 'Eine geschlossene Linie braucht mindestens 3 Punkte.',
    'Waiting for the GPU': 'Warte auf freie GPU', 'Starting model': 'Starte Modell', 'Starting': 'Starte', 'running': 'läuft',
    'Turning the front forward': 'Richte Vorderseite aus', 'Preparing the picture': 'Bereite Bild vor', 'Cutting out with BiRefNet': 'Stelle frei mit BiRefNet',
    'Computing the shape': 'Berechne Form', 'No object found in the picture.': 'Kein Objekt im Bild gefunden.', 'No object found in the sheet.': 'Kein Objekt im Blatt gefunden.',
    'Picture without transparency and no BiRefNet: please use a cut-out PNG.': 'Bild ohne Transparenz und kein BiRefNet: bitte freigestelltes PNG verwenden.',
    'Not enough graphics memory for the mesh step: trying again with offloading to RAM': 'Grafikspeicher reicht für den Mesh-Schritt nicht: neuer Versuch mit Auslagerung in den Arbeitsspeicher',
    'Cleaning up and checking against the original shape': 'Räume auf und prüfe gegen die Originalform',
    'UV layout and copies for baking': 'UV-Layout und Kopien für das Backen', 'Preparing the mesh (smooth borders, splinters, density)': 'Bereite Netz vor (Grenzen glätten, Splitter, Dichte)',
    'Transferring to the original shape and the parts': 'Übertrage auf die Originalform und die Teile',
    'TRELLIS (local, shape with colors)': 'TRELLIS (lokal, Form mit Farbe)', 'TripoSG (local, detailed shape)': 'TripoSG (lokal, detaillierte Form)',
    'TripoSR (local)': 'TripoSR (lokal)', 'BiRefNet (cut-out)': 'BiRefNet (Freisteller)', 'Ollama language models': 'Ollama-Sprachmodelle', 'SDXL image model': 'SDXL-Bildmodell',
    'Picture to 3D, rough shape with vertex colors. Runs in the Python environment in WSL.': 'Bild zu 3D, grobe Form mit Vertex-Farben. Läuft über die Python-Umgebung in WSL.',
    'License does not apply in the EU, the UK and South Korea.': 'Lizenz gilt nicht in EU, UK und Südkorea.',
    'Cuts objects out. TripoSR uses it automatically when it is found.': 'Stellt Objekte frei. TripoSR nutzt ihn automatisch, wenn er gefunden wurde.',
    "Makes pictures in the viewer's Image tab (through ComfyUI, with LoRAs).": "Erzeugt Bilder im Viewer-Reiter 'Bild' (über ComfyUI, mit LoRAs).",
    'No Chisel template for this model yet': 'Noch keine Chisel-Vorlage für dieses Modell', 'There is no template for this model yet.': 'Für dieses Modell gibt es noch keine Vorlage.',
    'Image model: the best pictures for 3D (view and part counts as asked), 4 steps': 'Bildmodell: die besten Vorlagen für 3D (Ansicht und Teilezahl wie verlangt), 4 Schritte',
    'Cut-out: removes the background before TRELLIS turns a picture into 3D': 'Freisteller: entfernt den Hintergrund, bevor TRELLIS ein Bild in 3D umsetzt',
    'Image model: base for SDXL LoRAs (styles, view sheets); 25 steps': 'Bildmodell: Grundlage für SDXL-LoRAs (Stile, Ansichtsblätter); 25 Schritte',
    'Use is allowed, also commercially, but with prohibitions (license attachment A, e.g. deception, harming people). The restrictions also apply to pictures you pass on.':
      'Nutzung erlaubt, auch kommerziell, aber mit Verboten (Anhang A der Lizenz, z. B. Täuschung, Schaden an Personen). Die Beschränkungen gelten auch für weitergegebene Bilder.',
    'Connect (or set up) ComfyUI first: the files go into its model folders.': 'Erst ComfyUI anbinden (oder einrichten): die Dateien kommen in seine Modellordner.',
    'Connect ComfyUI first: the files go into its model folders.': 'Erst ComfyUI anbinden: die Dateien kommen in seine Modellordner.',
    'A download is already running. Please wait or cancel it.': 'Es läuft schon ein Download. Bitte warten oder abbrechen.',
    "A picture is being made: afterwards click 'Reload' in the Image tab.": "Ein Bild wird gerade erzeugt: danach im Bild-Reiter 'Neu einlesen'.",
    'The setup is for Windows only (on Linux: bash setup/chisel_setup.sh).': 'Die Einrichtung gibt es nur für Windows (in Linux: bash setup/chisel_setup.sh).',
    'ComfyUI is not connected yet.': 'ComfyUI ist noch nicht angebunden.', 'LoRAs as .safetensors, embeddings as .safetensors or .pt': 'LoRAs als .safetensors, Embeddings als .safetensors oder .pt',
    'FLUX.2 klein 9B needs another text encoder: not supported yet': 'FLUX.2 klein 9B braucht einen anderen Text-Encoder: noch nicht unterstützt',
    'Text encoder qwen_3_4b.safetensors missing (ComfyUI folder text_encoders)': 'Text-Encoder qwen_3_4b.safetensors fehlt (ComfyUI-Ordner text_encoders)',
    'flux2-vae.safetensors missing (ComfyUI folder vae)': 'flux2-vae.safetensors fehlt (ComfyUI-Ordner vae)',
    'Chisel does not support Flux.1 models yet (FLUX.2 klein it does)': 'Flux.1-Modelle unterstützt Chisel noch nicht (FLUX.2 klein schon)',
    'Name with a space, comma or bracket: please rename the file': 'Name mit Leerzeichen, Komma oder Klammer: bitte die Datei umbenennen',
    "In the viewer, click 'Connect ComfyUI' in the Image tab.": "Im Viewer im Reiter 'Bild' auf 'ComfyUI anbinden' klicken.",
    'ComfyUI runs directly on Windows on this PC': 'ComfyUI läuft direkt unter Windows auf diesem PC',
    'localhostForwarding=false in .wslconfig: Chisel uses the address of the WSL VM (this PC only)': 'localhostForwarding=false in .wslconfig: Chisel nutzt die Adresse der WSL-VM (nur dieser PC)',
    'set by hand (comfy_host in imaging.json)': 'von Hand gesetzt (comfy_host in imaging.json)', '(WSL address, found at start)': '(WSL-Adresse, beim Start ermittelt)',
    'ComfyUI does not start (3 minutes without an answer)': 'ComfyUI startet nicht (3 Minuten ohne Antwort)', 'ComfyUI no longer answers': 'ComfyUI antwortet nicht mehr',
    'ComfyUI returned no picture': 'ComfyUI hat kein Bild geliefert', 'No usable image model (SDXL / SD 1.5 / SD 2) found.': 'Kein nutzbares Bildmodell (SDXL / SD 1.5 / SD 2) gefunden.',
    'Filling would cover more than half of the model, there is no clear edge there. Paint the border with the brush first, then fill inside, or lower “Edge from”.':
      'Füllen würde mehr als die Hälfte des Modells erfassen, dort gibt es keine klare Kante. Male erst die Grenze mit dem Pinsel und fülle dann innen, oder senke „Kante ab“.',
    'Nothing to undo': 'Nichts zum Rückgängigmachen', 'Nothing changed': 'Nichts geändert', 'Marks removed': 'Markierungen entfernt',
    'New project (empty scene)': 'Neues Projekt (leere Szene)', 'Python script': 'Python-Skript', 'Edited by you': 'Bearbeitung durch Nutzer', 'Saved by hand': 'Manuell gespeichert',
    'Project name: 1-60 characters, only letters, digits, spaces, - and _': 'Projektname: 1-60 Zeichen, nur Buchstaben, Ziffern, Leerzeichen, - und _',
    'Please give it a name of its own (e.g. “Head”), “New folder” is not allowed.': 'Bitte einen eigenen Namen vergeben (z. B. „Kopf“), „Neuer Ordner“ geht nicht.',
    'The name is too long (at most 40 characters).': 'Der Name ist zu lang (höchstens 40 Zeichen).', 'The parent folder no longer exists.': 'Der übergeordnete Ordner existiert nicht mehr.',
    'The mask needs a name.': 'Die Maske braucht einen Namen.', 'The folder no longer exists.': 'Der Ordner existiert nicht mehr.',
    'Picture missing': 'Bild fehlt', 'Picture is larger than 12 MB': 'Bild ist größer als 12 MB', 'Only PNG, JPEG or WebP': 'Nur PNG, JPEG oder WebP',
    'Please add a comment: what should the agent take from the picture?': 'Bitte einen Kommentar angeben: Was soll der Agent aus dem Bild übernehmen?',
    'The comment must not be empty': 'Kommentar darf nicht leer sein', 'Picture not found': 'Bild nicht gefunden', 'Text missing': 'Text fehlt',
    'Leave Full mode first, then switch the project.': 'Erst Full Mode beenden, dann das Projekt wechseln.',
    'Jobs are still running. Wait for them or use job_cancel.': 'Es laufen noch Jobs. Erst abwarten oder job_cancel.', 'A project switch is already running.': 'Ein Projektwechsel läuft bereits.',
    'Please give at least one folder or drive, e.g. D:\\': 'Bitte mindestens einen Ordner oder ein Laufwerk angeben, z. B. D:\\',
    'This Chisel server runs without a Blender window (background mode), so there is no Full mode here. Stop it and start the server in the Blender panel “Chisel”.':
      'Dieser Chisel-Server läuft ohne Blender-Fenster (Hintergrundmodus), darum gibt es hier keinen Full Mode. Beende ihn und starte den Server im Blender-Panel „Chisel“.',
    'WSL not installed or without a Linux distribution': 'WSL nicht installiert oder ohne Linux-Distribution',
    'per model': 'je Modell', 'no output': 'keine Ausgabe',
  };
  const DE_PATTERNS = [
    [/^([^\n]*)\nAdresse: (\S*)\n([\s\S]*)$/, (m, dir, url, why) => `${dir}\nAdresse: ${url}\n${tr(why)}`],
    [/^(.+) takes only one picture, no extra views or view sheets$/, '$1 nimmt nur ein Bild, keine weiteren Ansichten oder Ansichtsblätter'],
    [/^RAM low \(([\d.]+) GB free < ([\d.]+) GB\): (generator|ComfyUI) stopped,? so the PC stays usable\.?$/, (m, a, b, w) => `RAM knapp (${a} GB frei < ${b} GB): ${w === 'generator' ? 'Generator' : 'ComfyUI'} beendet, damit der PC bedienbar bleibt.`],
    [/^RAM low \(([\d.]+) GB free\): picture not started so the PC stays usable\.$/, 'RAM knapp ($1 GB frei): Bild nicht gestartet, damit der PC bedienbar bleibt.'],
    [/^(\d+) folders checked$/, '$1 Ordner geprüft'], [/^License excludes region (\w+)$/, 'Lizenz schließt Region $1 aus'],
    [/^(TripoSR|TripoSG|TRELLIS) runs through WSL, but wsl\.exe was not found\.$/, '$1 läuft über WSL, aber wsl.exe wurde nicht gefunden.'],
    [/^Python environment incomplete: ([\s\S]*)$/, 'Python-Umgebung unvollständig: $1'], [/^No Python environment found next to (.+)\.$/, 'Keine Python-Umgebung neben $1 gefunden.'],
    [/^Unknown model: (.+)$/, 'Unbekanntes Modell: $1'], [/^Please accept the license \((.+)\) first\.$/, 'Bitte erst die Lizenz ($1) akzeptieren.'],
    [/^No model folder for '(.+)' found on a Windows drive\. Add one to ComfyUI's extra_model_paths\.yaml or use chisel_setup\.$/, "Kein Modellordner für '$1' auf einem Windows-Laufwerk gefunden. Ordner in ComfyUIs extra_model_paths.yaml eintragen oder chisel_setup nutzen."],
    [/^Not enough space on (.+): ([\d.]+) GB needed \(\+1 GB reserve\), ([\d.]+) GB free\.$/, 'Zu wenig Platz auf $1: $2 GB nötig (+1 GB Reserve), $3 GB frei.'],
    [/^Reload failed: ([\s\S]*)$/, 'Neu einlesen fehlgeschlagen: $1'], [/^Checking partial download (.+)$/, 'Prüfe Teil-Download $1'],
    [/^Download (.+): no connection \(([\s\S]*)\)$/, 'Download $1: keine Verbindung ($2)'],
    [/^(.+): ([\d.]+) \/ ([\d.]+) GB · (\d+) MB\/s · (\d+:\d+) left$/, '$1: $2 / $3 GB · $4 MB/s · noch $5'],
    [/^(.+): checksum or size does not match \(file discarded\)\. Please load it again\.$/, '$1: Prüfsumme oder Größe stimmt nicht (Datei verworfen). Bitte noch einmal laden.'],
    [/^No usable ComfyUI found\. ([\s\S]*)\. Set it up: setup\\chisel_setup\.cmd in the add-on folder\.$/, (m, a) => `Kein nutzbares ComfyUI gefunden. ${a.replace(/no ComfyUI in WSL \(looked for ([^)]*)\)/, 'kein ComfyUI in WSL (gesucht: $1)').replace('WSL not installed or without a Linux distribution', 'WSL nicht installiert oder ohne Linux-Distribution').replace(/no ComfyUI on Windows \(Desktop app, portable build or a folder with main\.py and comfy\\ plus a venv\)/, 'kein ComfyUI unter Windows (Desktop-App, Portable oder Ordner mit main.py und comfy\\ samt venv)')}. Einrichten: setup\\chisel_setup.cmd im Addon-Ordner.`],
    [/^Not found: (.+)$/, 'Nicht gefunden: $1'], [/^Chisel does not support (.+) models yet \(only SDXL, SD 1\.5, SD 2\)$/, '$1-Modelle unterstützt Chisel noch nicht (nur SDXL, SD 1.5, SD 2)'],
    [/^ComfyUI runs in WSL \((\w+)\); WSL forwards 127\.0\.0\.1 to Windows$/, 'ComfyUI läuft in WSL ($1); WSL leitet 127.0.0.1 an Windows weiter'],
    [/^No free port between (\d+) and (\d+) for ComfyUI$/, 'Kein freier Port zwischen $1 und $2 für ComfyUI'], [/^ComfyUI quit while starting: ([\s\S]*)$/, 'ComfyUI ist beim Start beendet: $1'],
    [/^ComfyUI quit \(code (-?\d+)\): ([\s\S]*)$/, 'ComfyUI wurde beendet (Code $1): $2'], [/^ComfyUI error: ([\s\S]*)$/, 'ComfyUI-Fehler: $1'],
    [/^Starting ComfyUI · ([\s\S]*)$/, 'Starte ComfyUI · $1'], [/^Model '(.+)' unknown\. Available: ([\s\S]*)$/, "Modell '$1' unbekannt. Vorhanden: $2"],
    [/^(LoRA|Embedding) '(.+)' is for (.+), the model is (.+): they do not fit together\.$/, "$1 '$2' ist für $3, das Modell ist $4: passt nicht zusammen."],
    [/^Embedding '(.+)' is not readable: ([\s\S]*)$/, "Embedding '$1' ist nicht lesbar: $2"], [/^Picture (i\d{4}) not found$/, 'Bild $1 nicht gefunden'],
    [/^Picture: ([\s\S]*)$/, 'Bild: $1'], [/^Step (\d+)\/(\d+)( · RAM free ([\d.]+) GB)?$/, (m, a, b, r, g) => `Schritt ${a}/${b}${r ? ` · RAM frei ${g} GB` : ''}`],
    [/^Loading model (.+?)( · RAM free ([\d.]+) GB)?$/, (m, a, r, g) => `Lädt Modell ${a}${r ? ` · RAM frei ${g} GB` : ''}`],
    [/^Reading the picture \(DINOv2, (\d+) views?\)$/, (m, n) => `Bild auswerten (DINOv2, ${n} Ansicht${n === '1' ? '' : 'en'})`],
    [/^BiRefNet not usable \(([\s\S]*)\), simple cut-out$/, 'BiRefNet nicht nutzbar ($1), einfache Freistellung'], [/^Loading model \((.+)\)$/, 'Lade Modell ($1)'],
    [/^Making the mesh \(resolution (\d+)\)$/, 'Erzeuge Mesh (Auflösung $1)'], [/^QuadriFlow running \((\d+) s\)(, attempt (\d+))?$/, (m, s, a, n) => `QuadriFlow läuft (${s} s)${a ? `, Versuch ${n}` : ''}`],
    [/^Repainted: (.+), (\d+) faces \((.+)\)$/, 'Neu bemalt: $1, $2 Flächen ($3)'], [/^“(.+)” already exists here\.$/, '„$1“ gibt es hier schon.'],
    [/^“(.+)” already exists in this folder\.$/, '„$1“ gibt es in diesem Ordner schon.'], [/^File not found: (.+)$/, 'Datei nicht gefunden: $1'],
    [/^Project '(.+)' already exists\. project_open opens it\.$/, "Projekt '$1' gibt es schon. project_open öffnet es."],
    [/^Project '(.+)' not found\. Available: ([\s\S]*)$/, "Projekt '$1' nicht gefunden. Vorhanden: $2"], [/^Model scan (.+)$/, 'Modell-Scan $1'],
    [/^'(.+)' is not in the last scan\. Scan first\.$/, "'$1' ist nicht im letzten Scan. Erst scannen."], [/^Could not process the picture: ([\s\S]*)$/, 'Bild konnte nicht verarbeitet werden: $1'],
    [/^Not applied in Blender: ([\s\S]*)$/, 'In Blender nicht übernommen: $1'], [/^Generating (.+) with (.+)$/, (m, a, b) => `Generiere ${a} mit ${tr(b)}`],
    // version labels written by the server
    [/^Group (.+) deleted$/, 'Gruppe $1 gelöscht'], [/^(.+) deleted$/, '$1 gelöscht'], [/^(.+) changed$/, '$1 verändert'], [/^(.+) copied$/, '$1 kopiert'],
    [/^Shown: (.+)$/, 'Eingeblendet: $1'], [/^Hidden: (.+)$/, 'Ausgeblendet: $1'], [/^Boolean \((\w+)\) on (.+)$/, 'Boolean ($1) an $2'],
    [/^Sculpt (\w+) on (.+)$/, 'Sculpt $1 an $2'], [/^Material on (.+)$/, 'Material an $1'], [/^Mesh from mask (.+)$/, 'Netz aus Maske $1'],
    [/^(.+) made from data$/, '$1 aus Daten angelegt'], [/^(.+) from profile$/, '$1 aus Profil'], [/^(.+) scattered on (.+)$/, '$1 auf $2 verteilt'],
    [/^(.+) placed on (.+)$/, '$1 auf $2 gesetzt'], [/^(.+) fitted to (.+)$/, '$1 an $2 eingepasst'], [/^(.+) merged with (.+)$/, '$1 mit $2 verschmolzen'],
    [/^Local remesh: (.+)$/, (m, a) => `Lokal neu vernetzt: ${a === 'sphere' ? 'Kugel' : a}`], [/^Parts found: ([\s\S]+)$/, 'Teile erkannt: $1'], [/^Parts marked: ([\s\S]+)$/, 'Teile markiert: $1'],
    [/^(.+) rigged$/, '$1 geriggt'], [/^(.+) attached to (.+)$/, '$1 an $2 gehängt'], [/^Walk cycle (.+)$/, 'Laufanimation $1'],
    [/^Texture projected onto (.+)$/, 'Textur auf $1 projiziert'], [/^(.+) painted \((\d+) regions\)$/, '$1 bemalt ($2 Bereiche)'], [/^Texture of (.+) baked$/, 'Textur von $1 eingebrannt'],
    [/^Parts of (.+) found$/, 'Teile von $1 erkannt'], [/^Spot repainted \((.+)\)$/, (m, a) => `Stelle neu bemalt (${a === 'point' ? 'Punkt' : a})`],
    [/^Deleted by you: ([\s\S]+)$/, 'Von dir gelöscht: $1'],
    [/^Full mode is on: delete the object in Blender, then click Done\.$/, 'Full-Modus ist an: lösche das Objekt in Blender und klicke dann „Fertig“.'],
    [/^This is not the current step\. Load it in Blender first, then delete\.$/, 'Das ist nicht der aktuelle Schritt. Lade ihn zuerst in Blender, dann löschen.'],
    [/^No object '(.+)' in the scene \(it may be gone already, reload the viewer\)$/, "Kein Objekt '$1' in der Szene (vielleicht schon gelöscht, Viewer neu laden)"],
    [/^'(.+)' is a mask: delete it in Full mode under Layers$/, "'$1' ist eine Maske: lösche sie im Full-Modus unter Ebenen"],
    [/^Normal map: (.+)$/, 'Normal-Map: $1'], [/^Retopology: (.+)$/, 'Retopologie: $1'], [/^Generated: ([\s\S]+)$/, 'Generiert: $1'],
    [/^([\s\S]+) \(partly\)$/, '$1 (teilweise)'], [/^([a-z_]+(?:, [a-z_]+)*) on (.+)$/, '$1 an $2'], [/^(.+) added$/, '$1 angelegt'],
    [/^(v\d{4}) · ([\s\S]+)$/, (m, v, l) => `${v} · ${tr(l)}`], [/^(v\d{4}): ([\s\S]+)$/, (m, v, l) => `${v}: ${tr(l)}`],
  ];

  const more = window.chiselI18nMore;  // js/i18n_masks.js
  if (more) {
    Object.assign(EXACT, more.exact); PATTERNS.unshift(...more.patterns);
    Object.assign(DE_EXACT, more.deExact); DE_PATTERNS.unshift(...more.dePatterns);
  }

  function tr(text) {
    if (!text) return text;
    const raw = String(text);
    const key = raw.trim();
    if (!key || !/[A-Za-zÄÖÜäöüß]|\d,\d/.test(key)) return raw;
    const [exact, patterns] = lang === 'en' ? [EXACT, PATTERNS] : [DE_EXACT, DE_PATTERNS];
    let out = Object.hasOwn(exact, key) ? exact[key] : undefined;
    if (out === undefined) {
      for (const [re, rep] of patterns) {
        if (re.test(key)) { out = key.replace(re, rep); break; }
      }
    }
    if (out === undefined && key.includes(' · ')) {  // a status joined from parts: translate the parts
      const parts = key.split(' · ');
      const done = parts.map((p) => tr(p));
      if (done.some((t, k) => t !== parts[k])) out = done.join(' · ');
    }
    if (out === undefined || out === key) return raw;
    const lead = raw.match(/^\s*/)[0];
    const trail = raw.match(/\s*$/)[0];
    return lead + out + trail;
  }
  window.chiselT = tr;

  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
  function skip(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    return !el || el.closest('[data-noi18n], script, style, textarea');
  }
  function doText(node) {
    if (skip(node) || node.parentElement.closest('[data-noi18n-text]')) return;
    const t = tr(node.nodeValue);
    if (t !== node.nodeValue) node.nodeValue = t;
  }
  function doEl(el) {
    if (el.closest('[data-noi18n], script, style')) return;
    for (const a of ATTRS) {
      if (el.hasAttribute(`data-noi18n-${a}`)) continue;
      const v = el.getAttribute(a);
      if (v) { const t = tr(v); if (t !== v) el.setAttribute(a, t); }
    }
    if (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit') && el.value) {
      const t = tr(el.value); if (t !== el.value) el.value = t;
    }
  }
  function walk(root) {
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1) return;
    doEl(root);
    const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let n;
    while ((n = it.nextNode())) { if (n.nodeType === 3) doText(n); else doEl(n); }
  }
  walk(document.body);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doEl(m.target);
      else for (const n of m.addedNodes) walk(n);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  for (const name of ['alert', 'confirm', 'prompt']) {
    const orig = window[name].bind(window);
    window[name] = (msg, ...rest) => orig(tr(msg), ...rest);
  }
  addSwitcher();

  function addSwitcher() {
    const conn = document.getElementById('conn');
    if (!conn) return;
    const sel = document.createElement('select');
    sel.className = 'langsel';
    sel.setAttribute('aria-label', lang === 'en' ? 'Language' : 'Sprache');
    sel.dataset.noi18n = '';
    for (const [v, l] of [['en', 'EN'], ['de', 'DE']]) {
      const o = document.createElement('option');
      o.value = v; o.textContent = l; o.selected = v === lang;
      sel.append(o);
    }
    sel.addEventListener('change', () => {
      try { localStorage.setItem('chisel-lang', sel.value); } catch { /* storage blocked */ }
      location.reload();
    });
    conn.parentElement.insertBefore(sel, conn);
  }
})();
