# Chisel · Einstieg auf Deutsch

**Mit Chisel modellierst du von Hand im Browser.** Blender hält die Szene und speichert Projektversionen als `.blend`. Dafür brauchst du keinen Agenten.

![Der Chisel-Viewer im Edit-Modus. Die obere Fläche eines Würfels wird nach oben extrudiert, eingefasst und nach innen gedrückt, dann dreht sich die Ansicht zur neuen Vertiefung.](readme/core/chisel-hero.gif)

*Aufgenommen in Core dev.104 · Obere Würfelfläche extrudieren, mit Inset einfassen und nach innen drücken.*

[English](../README.md) · [Änderungen und Prüfstand](release-review.md) · [Änderungen](../CHANGELOG.md)

> **Entwicklungsstand 0.44.0-dev.28** · Die [Änderungen](../CHANGELOG.md#unreleased) gehören zum Entwicklungszweig. Für die veröffentlichte Version gibt es [Chisel Core 0.43.0](https://github.com/danny094/chisel/releases/tag/0.43) und die [passende Anleitung](https://github.com/danny094/chisel/blob/0.43/docs/notes-de.md). Vor dem Testen eine Kopie des Projektordners anlegen.

## Vom Start bis zum ersten Würfel

Du brauchst Blender, einen WebGL-fähigen Browser und das passende Core-Erweiterungs-ZIP. Das Manifest nennt Blender 4.2 als Mindestversion. Die tatsächlich geprüfte Umgebung steht im [Prüfstand](release-review.md). Das Core-ZIP enthält [three.js und three-mesh-bvh](../chisel_mcp/viewer/vendor/SOURCES.json). Der Browser lädt beide schon beim ersten Öffnen vom lokalen Blender-Server.

1. Speichere offene Arbeiten. Starte für Chisel eine eigene Blender-Sitzung. Beim Serverstart kann Chisel das letzte Projekt wieder öffnen.
2. Öffne in Blender **Edit → Preferences → Get Extensions**. Wähle im Menü oben rechts **Install from Disk…** und die ungeöffnete ZIP-Datei der Erweiterung. Prüfe unter **Add-ons**, ob **Chisel MCP** aktiviert ist.
3. Öffne im 3D-Viewport mit `N` die Seitenleiste. Wähle **Chisel → Server starten → Viewer öffnen**. Lass Blender geöffnet. Für eine neue Browsersitzung nutze erneut **Viewer öffnen**.
4. Wähle **Neues Projekt → Edit → Grundform → Würfel**. Lass **Vorunterteilen** für sechs Flächen aus. Die Flächenauswahl ist aktiv. Klicke auf eine Fläche, drücke `E`, bewege den Zeiger und bestätige mit `Enter`.
5. Klicke auf **Fertig** und prüfe den Verlauf. Für einen eigenen Speicherpunkt kontrolliere im Chisel-Panel von Blender den Projektnamen und wähle **Version speichern**. Warte, bis die Version im Verlauf erscheint, bevor du eine Kopie öffnest.

<p align="center"><img src="readme/core/chisel-startcard-de.png" width="640" alt="Neues Projekt in Chisel Core mit Edit, Retopo und Sculpt."></p>

Wir haben die integrierte Bild- und 3D-Generierung vorerst aus Core herausgenommen. Ihre Rückkehr ist geplant. Die [optionale MCP-Anbindung](#mcp-bei-bedarf) bleibt verfügbar.

## Arbeitsbereiche

<table>
<tr>
<td width="50%"><img src="readme/core/chisel-object.png" alt="Objektmodus mit zwei Würfeln, einer davon gedreht, links die Objektwerkzeuge."><br><b>Objekt</b></td>
<td width="50%"><img src="readme/core/chisel-edit.png" alt="Edit-Modus mit einem Würfel, oben eingefasst und nach innen extrudiert, links die Edit-Werkzeuge."><br><b>Edit</b></td>
</tr>
<tr>
<td width="50%"><img src="readme/core/chisel-sculpt.png" alt="Sculpt-Modus mit Pinselgröße, Stärke, X-Symmetrie und Pinseln links und einer modellierten Kopfform."><br><b>Sculpt</b></td>
<td width="50%"><img src="readme/core/chisel-retopo.png" alt="Retopo-Modus mit einem Quad auf der Oberfläche einer modellierten Kopfform."><br><b>Retopo</b></td>
</tr>
</table>

*Screenshots aus Core dev.104 in einem Testprojekt (Oberfläche auf Englisch).*

- **Objekt** zum Auswählen und Positionieren ganzer Teile.
- **Edit** für freie Polygonnetze, Extrusion, Ringschnitte und das Isolieren von Flächengruppen.
- **Sculpt** zum Formen eines geeigneten Netzes oder einer neuen Grundform. Mehrere benannte Masken können gleichzeitig vor Pinselstrichen schützen.
- **Rig** zum Aufbauen von Gelenkketten und Testen von Posen.
- **Retopo** für Quads auf einem Referenznetz. Bestehende Retopo-Masken bleiben an ihre Vorlage gebunden.

Edit und Sculpt arbeiten bei geeigneten Objekten am selben Netz. Der Moduswechsel erhält die Topologie. Beim Verbinden bleiben die ursprünglichen Flächen erhalten. Ein ausdrücklich gewählter Voxel-Remesh baut die Oberfläche neu auf.

## In Blender weiterarbeiten

Kopiere die gespeicherte Version aus `<Projekt>/versions/<Version>/scene.blend` in einen anderen Ordner. Öffne diese Kopie in Blender und wähle **Datei → Speichern unter …**. Prüfe, ob das gewünschte Netz enthalten ist. Laufende Bearbeitungen und Vorschauen können im gespeicherten Stand fehlen. Behalte den Projektordner mit Verlauf und Projektdaten. Vermeide paralleles Schreiben in dieselbe Datei.

## MCP bei Bedarf

Der lokale Standard-Endpunkt ist `http://127.0.0.1:8765/mcp`. Es gilt der im Blender-Panel angezeigte Port. Ohne eigenes Token in den Einstellungen erzeugt Core beim ersten Start ein privates Token für das Blender-Profil. Ein stdio-Client kann die installierte [Bridge](../chisel_mcp/bridge/chisel_stdio.py) mit Python 3 starten. Über `--token-file` übergibst du den Pfad zu `chisel/mcp-token` im Blender-Konfigurationsordner. Halte Zugangsdaten aus URLs, Protokollen und Fehlerberichten heraus.

[Support](https://github.com/danny094/chisel/issues) · [Kontakt](mailto:trlon.devs.dk@gmail.com) · [Entwicklung und Tests](mac-edit-dev.md) · [Lizenz](../LICENSE)

---

## Historische Entwicklernotizen

Die folgenden Notizen dokumentieren ältere Entwicklungsstände. Versionsnummern, Installationswege, Werkzeuge, Zugang und Generatoren können vom heutigen Core-Paket abweichen. Für den Einstieg gilt die Anleitung oben.

<details>
<summary>Frühere Installation, Generatoren und technische Notizen anzeigen</summary>

Ein Blender-Addon, das mehrere Zugänge zur selben Szene bereitstellt:

```
                  ┌─ /mcp            → Agenten (MCP, Streamable HTTP)
                  ├─ /api/tools/...  → Skripte und Programme (REST, gleiche Tools)
Blender-Addon ────┤
                  ├─ /viewer/        → Mensch (Browser, live per SSE)
                  └─ /llms.txt       → Doku für Agenten, aus den Tools erzeugt
```

- **Agenten** modellieren, sculpten, generieren und prüfen über 41 Tools. Jeder Schritt wird ein Checkpoint.
- **Du** siehst alles live im Viewer: drehen, mit dem Achsensymbol auf Vorne, Seite oder Oben springen, Animationen abspielen, Versionen durchblättern, Anmerkungen am Modell setzen, Teile markieren (Helm, Gesicht, Stiefel …), Referenzbilder mit Kommentar hinzufügen.
- **Full Mode**: Du bearbeitest selbst in Blender, der Agent pausiert so lange.

Es braucht keine Python-Pakete außer dem, was Blender mitbringt. Unabhängig vom AI Workspace nutzbar.

## Installation

1. Blender → *Edit → Preferences → Get Extensions* → Menü oben rechts → **Install from Disk…** → `dist/chisel_mcp-0.9.1.zip`
2. **Blender neu starten** (nach Updates wichtig).
3. 3D-Ansicht → `N` → Reiter **Chisel** → **Server starten**, dann **Viewer öffnen**.

In den Addon-Einstellungen: Port, Projektordner, Token, Autostart, `blender_python` erlauben und für die Generatoren den Ordner, die Region (Lizenzprüfung, Standard `EU`) sowie die API-Keys für Meshy und Tripo.

**Ohne Oberfläche:**

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b --factory-startup --python "$HOME\Documents\Blender addon\run_headless.py" -- --port 8765 --region EU
```

Optionen: `--project DIR`, `--token TEXT`, `--allow-python`, `--fresh`, `--backends DIR`, `--region EU`. Cloud-Keys über `MESHY_API_KEY` / `TRIPO_API_KEY`. Im Hintergrundmodus gibt es keinen Full Mode.

## Agenten verbinden

**Claude Code** (bei dir schon eingetragen):

```powershell
claude mcp add --transport http chisel http://127.0.0.1:8765/mcp
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.chisel]
url = "http://127.0.0.1:8765/mcp"
```

Nur stdio möglich? Dann die Brücke `chisel_stdio.py` nutzen, das Python von Blender genügt. **AI Workspace:** Ziel `http://host.docker.internal:8765` in `WORKSPACE_ALLOWED_TARGETS` eintragen. Schreibende Tools brauchen dort noch die Backend-Änderung für lokale HTTP-Ziele.

## Skill für Agenten

`skill/chisel-blender/` enthält Arbeitsweise, Konventionen, Qualitäts-Checkliste und Hilfsskripte:

| Skript | Zweck |
|---|---|
| `check_server.py` | Läuft Chisel? Modus, Sperre, Versionen, offene Anmerkungen, Referenzen |
| `chisel.py` | Tools per REST aufrufen, `--wait` für Jobs, `--image` speichert Renders, `docs` zeigt die Referenz |
| `recipe.py` | Fertige `build`-Anfragen: Haus, Baum, Fels, Tisch, Stuhl, Zaun (`--send` führt direkt aus) |
| `palette.py` | Erprobte Farbpaletten als Hex, Umrechnung Hex in Linear |

Installiert für Claude Code unter `~/.claude/skills/chisel-blender`.

## Tools

| Tool | Art | Zweck |
|---|---|---|
| `scene_inspect` | lesen | Objekte, Maße, Polygone, Modifier, Materialien |
| `mesh_analyze` | lesen | Löcher, nicht-manifold, Teile, Wasserdichtheit, X-Symmetrie, als Zahlen |
| `render_preview` | lesen | Mehrere Ansichten in einem Bild. Stile: `studio` (schnell), `clay`, `matcap`, `final` (EEVEE, echte Farben, Leuchten), `toon` (Tuschekonturen). `compare_reference` stellt eine Referenz links daneben, `backdrop: light` für helle Vorlagen, `frames: [1,7,13]` zeigt Animationsmomente |
| `check_overlaps` | lesen | Findet Teile, die sich durchdringen, ohne Bild. Gestreute und aufgesetzte Teile werden nicht gegen ihr Ziel geprüft |
| `annotations_list` / `annotation_resolve` | lesen/schreiben | Anmerkungen aus dem Viewer lesen und abhaken |
| `references_list` / `reference_get` / `reference_add` | lesen/schreiben | Referenzbilder mit Kommentar |
| `build` | schreiben | **Mehrere Schritte, ein Checkpoint.** Erste Wahl |
| `object_add` | schreiben | Grundformen inkl. `prism`, `wedge`, `pyramid`, `half_cylinder`, direkt mit `dimensions`, `material`, `modifiers`, `group`, `replace` |
| `profile_extrude` | schreiben | 2D-Umriss → Körper (Giebel, Bögen, Schilder) oder gedreht (`lathe`: Vasen, Säulen). `mirror` für symmetrische Umrisse, `smooth` für Kurven |
| `scatter` | schreiben | Viele kleine Teile auf einer Fläche, als **ein** Objekt: Dachziegel im Raster, Steine zufällig, `avoid` hält Tür und Fenster frei |
| `place_on_surface` | schreiben | Objekt exakt auf eine Fläche setzen (Schornstein aufs Dach), ohne Höhen auszurechnen |
| `group_delete` | schreiben | Ganze Gruppe löschen, um ein Bauteil neu zu bauen |
| `project_list` / `project_new` / `project_open` | lesen/schreiben | Projekte anzeigen, neu anlegen (leere Szene), wechseln |
| `project_open_blend` | schreiben | eine eigene .blend-Datei als neues Projekt öffnen (die Datei selbst bleibt unverändert) |
| `mesh_from_data` | schreiben | Eigene Form aus Vertices und Flächen (letzter Ausweg) |
| `object_transform` / `object_duplicate` / `object_delete` / `object_boolean` | schreiben | Objekte bearbeiten |
| `mesh_modify` | schreiben | Remesh, Decimate, Subdivide, Smooth, Solidify, Bevel, Mirror, beliebiger Modifier, Merge, Löcher füllen, Normalen, Symmetrize … |
| `sculpt_region` | schreiben | inflate, deflate, smooth, flatten, noise, crack, move |
| `material_set` | schreiben | Farbe als `#RRGGBB`, Rauheit, Metall, Emission |
| `file_import` / `file_export` | schreiben | glb/gltf/obj/fbx/stl/ply |
| `texture_project` | schreiben | Scharfe Bilder als echte Textur aufs Modell projizieren (exportiert ins GLB). Weitere Referenzen mit Ansicht hinten/seitlich werden automatisch mitgenommen, ein Seitenbild deckt bei symmetrischen Modellen beide Seiten ab; Seiten bekommen eine Grundfarbe, die Rückseite weiche Farben ohne Details (`back: blur|base|mirror`) |
| `paint_regions` | schreiben | Der Agent texturiert selbst: Bereiche (Helm, Weste, Stiefel …) bekommen Materialien mit Tarn- oder Stoffmuster, scharf aus jeder Richtung, ohne Fotolicht |
| `regions_auto` | schreiben | Teile automatisch finden und auf den Flächen speichern: Körperteile (Kopf, Torso, Arme, Hände, Beine, Füße links/rechts, aus den Rig-Gewichten oder der Körperform) oder Farbbereiche der aktuellen Textur (z. B. `dark_brown`). Danach malt der Agent nach Namen statt nach Koordinaten |
| `paint_at` | schreiben | Klick-Korrektur: Du setzt im Viewer eine Notiz auf eine Stelle („Stiefel schwarz“), der Agent malt das angeklickte Teil neu (auch spiegelbildlich und auf eingebrannten Modellen) und hakt die Notiz ab |
| `texture_bake` | schreiben | Alle Materialien in Farbbild (mit AO in den Ritzen), Rauheit und Normal Map einbrennen, damit glTF und Game-Engines sie lesen (~5 s bei 200.000 Dreiecken) |
| `rig_biped` / `animate_walk` | schreiben | Skelett für Figuren (T- oder A-Pose) mit automatischer Gewichtung, Lauf-Zyklus als Loop, optional mit `root_motion` vorwärts. Im Viewer unter Animation abspielbar |
| `segment_view` / `segment_apply` | lesen/schreiben | **Schnittstelle für KI-Agenten** zum Markieren von Teilen (Chisel selbst startet dafür kein Bildmodell; das Markieren macht der Nutzer im Viewer): Chisel zeigt schlichte Ansichten, der Agent benennt Kästen, kleine Teile werden vergrößert nachgeschaut (`zoom`, `part`). Die Grenzen rasten in Falten ein (Achsel, Leiste, Handgelenk), links/rechts-Verwechslungen zwischen Ansichten werden korrigiert. Mit `within` wird ein vorhandenes Teil fein aufgeteilt (Kopf → Gesicht, Augen, Nase, Mund, Ohren; Leitfaden `kind: face`), der Rest bleibt unverändert; neue Teile bekommen nur Farben, die im Objekt noch frei sind. Ergebnis: farbige Ebenen im Viewer (Markieren), mit dem Pinsel korrigierbar |
| `part_cut` | schreiben | Teil an seiner Farbgrenze abtrennen, mit **sauberer Schnittlinie**: die Zickzack-Grenze entlang der Dreiecke wird vorher auf der Oberfläche geglättet. Beide Seiten behalten dieselben Randpunkte und passen wieder zusammen. Die Glättung erzeugt keine Splitterkanten (< 0,2 mm) |
| `parts_list` | lesen | Alle benannten Teile: die du im Viewer markiert hast (Vorrang), Körperteile und Farbbereiche, mit Größe und Lage |
| `part_fit` | schreiben | Detailteil (Hand, Kopf, Rad, Griff …) an die Stelle der groben Version setzen, für jede Form: Ausrichten am groben Bereich, Größe und Seite über die Silhouette in allen Ansichten, groben Teil am Anschluss wegschneiden; meldet Abweichungen als Warnung. `mode: add` setzt ein neues Teil (Helm, Rucksack, Holster, Spiegel …) auf ein Modell, das es nicht hat: Lage, Größe, Drehung und Tiefe aus den Silhouetten der Ansichten, die das Teil zeigen |
| `part_merge` | schreiben | Eingepasstes Teil mit dem Körper zu **einem** geschlossenen Netz verschmelzen, ohne sichtbare Naht (Kopf am Hals, Hand am Arm, Henkel an Tasse, Ast am Stamm). Ein zerfetzter Lochrand am Körper wird vorher sauber nachgeschnitten. Nur ein Band um die Naht ändert sich; seine Breite wählt das Werkzeug selbst (so breit, wie das Teil noch eine Röhre ist, etwa am Handgelenk), damit Dicken-Unterschiede weich auslaufen. Jede Fläche merkt sich ihre Herkunft (Attribut `chisel_part`). Würde die Naht knicken oder offen bleiben, bleibt alles unverändert und die Meldung sagt warum |
| `remesh_local` | schreiben | Nur **eine Stelle** neu vernetzen, der Rest bleibt exakt wie er ist: lange, dünne oder unruhige Dreiecke (Naht, gestreckte Bereiche, Krusten aus dem Generator) werden gleichmäßig, die Form bleibt, dazu leichtes Glätten zum Rand hin auslaufend. Region: die Naht eines verschmolzenen Teils, eine Kugel (z. B. um eine Viewer-Notiz) oder eine gemalte Maske (Vertex-Gruppe) |
| `part_retopo` | schreiben (Job) | **Retopologie**: sauberes Quad-Netz als **neues Objekt** `<Objekt>_retopo`, das Original bleibt (Quelle für Details/Normal-Map). Die Kantenschleifen folgen nur den Grenzen **großer, zusammenhängender** Teile (Hals, Schulter, Handgelenk); kleine oder fleckige Teile (z. B. grobe Gesichtskästen eines Bildmodells) behalten nur ihre Farbe. `density` macht gewählte Teile feiner (z. B. Hände ×3, max. 3; nur das Hauptstück eines Teils, Splitter anderswo nicht). QuadriFlow läuft in einem eigenen Hintergrund-Blender: hängt es, wird es nach `timeout` beendet, wird der RAM knapp, ebenso – nichts geändert. Das **aufgeräumte** Ergebnis wird gegen die Originalform geprüft – Abdeckung gesamt und **pro Teil**, **gefaltete Flächen** – und sonst mit anderem Seed bzw. ohne Schleifen wiederholt (`attempts` im Ergebnis). Unmarkierte Flächen bleiben unmarkiert. `adaptive` (Dichte aus gemessener Form) ist experimentell und aus: QuadriFlow verträgt viele kleine Dichte-Inseln nicht. Getestet: Ganzkörper 300k → 10k Quads in ~55 s, Finger getrennt |
| `normal_bake` | schreiben (Job) | **Details als Normal-Map zurückholen**: feine Formen eines detailreichen Netzes (Lider, Lippen, Falten, Haarsträhnen) werden auf ein leichtes Netz gebacken – typisch nach `part_retopo`, das Original wird automatisch gefunden und nicht verändert. Das leichte Netz bekommt UV-Layout, glatte Schattierung und ein Material mit Normal-Map (eigene Kopie geteilter Materialien); der glTF-Export enthält sie. Backen im eigenen Hintergrund-Blender mit Timeout und RAM-Wächter. Getestet: Ganzkörper 300k → 10k in ~7 s, RAM-Spitze ~1,2 GB. Danach wird die Quelle **ausgeblendet** (bleibt für spätere Bakes erhalten; `hide_source: false` lässt sie sichtbar) |
| Viewer „Markieren“ | – | Ab 0.18.2 zeigt der Viewer die gespeicherten Teile **exakt pro Dreieck** (Blender schickt die Teil-Nummer jedes Dreiecks in der Reihenfolge der Modelldatei, mit Prüfpunkten; bei älteren Checkpoints der bisherige Näherungsweg). Der Pinsel erfasst nur Flächen, die mit der Stelle unter dem Pinsel zusammenhängen und zur selben Seite zeigen – der nächste Finger oder das andere Bein bleibt frei |
| Viewer „Full Mode“: Origin & Ordner | – | Ab 0.19.0 (Teil 1 der Spezifikation `docs/spezifikation-ebenen-masken.md`): **Rechtsklick ohne Ziehen** aufs Modell → Menü *Origin*: **setzen → neuer Ordner** legt einen eigenen Ordner mit Pflichtnamen an, **setzen → Unterordner** einen Ordner im rechts gewählten Ordner („Neuer Ordner“ wird abgelehnt); die Ansicht gleitet zum Punkt und dreht/zoomt um ihn (Detailansicht). Ist ein Ordner gewählt, wird der neue sein **Unterordner** (eigener Origin). **ausblenden/einblenden** wechselt zwischen Gesamtansicht und Punkt, **löschen** entfernt den Ordner samt Unterordnern (Rückfrage). Rechts nur noch **Ebenen** als Ebenenstapel wie in einem Bildprogramm (ab 0.19.3): Ordnerbaum mit Auge (blendet den Origin samt Unterordnern aus), Pfeil zum Auf-/Zuklappen (jeder Ordner, leere zeigen „leer“), Ordnersymbol, Einrückungslinien, Umbenennen per Doppelklick, Stift oder F2; ganz unten das **Hauptnetz** mit Auge und **Deckkraft 0–100 %**. Auf-/zugeklappt und ausgeblendet merkt sich der Browser pro Projekt. Gespeichert pro Projekt (`state.json`). Rechts ziehen verschiebt weiterhin |
| Viewer „Full Mode“: Masken-Netze | – | Ab 0.20.0 (Teil 2 der Spezifikation): **+** am Ordner legt eine **Maske** an – 4 Punkte auf die Oberfläche klicken ergibt das erste Viereck (Name als Vorschlag „Kopf 1“, änderbar; eigene Farbe). Ein Klick auf die Maske in der Liste bearbeitet sie: **Punkt ziehen** (gleitet auf der Oberfläche), **Randkante nach außen ziehen** = neues Viereck, **Klick auf eine Kante** = neuer Punkt, **zwei Punkte einer Fläche nacheinander anklicken** = verbinden (Fläche teilen), **Rechtsklick auf einen Punkt** = löschen, **Punkt auf Punkt ziehen** = verschmelzen, **Strg+Z** = rückgängig, Esc/Fertig beendet. Ab 0.22.0 **Messer**: Strg gedrückt halten und Punkte klicken oder ziehen, Strg loslassen (oder Enter) schneidet – an jeder gekreuzten Kante entsteht ein Punkt, die Punkte werden durch die Flächen verbunden; **Strg+Klick auf eine einzelne Kante** schneidet den ganzen Viereck-Ring (bleiben reine Vierecke). Spiegeln gilt für beides. Ab 0.22.1 **Einrasten an anderen Masken**: Beim Bearbeiten oder Anlegen zeigen alle anderen sichtbaren Masken ihre Punkte; ein Punkt (auch eine neue Ecke oder eine herausgezogene Kante), der näher als ~11 px an einem fremden Punkt landet, übernimmt dessen exakte Lage – gespiegelt auch die Partnerseite. Ab 0.22.2 auch auf fremden **Randkanten**: Die andere Maske bekommt dort automatisch einen Gegenpunkt (gespiegelt), beide teilen ihn exakt. Ab 0.22.3 verschmelzen auch Punkte derselben Maske, sobald sie sich treffen: beim Punktziehen und beim Kante herausziehen (z. B. einen Ring schließen), mit gelber Vorschau, gespiegelt auf beiden Seiten. Ab 0.23.0 **Glätten-Pinsel**: Shift gedrückt halten und über das Netz ziehen – die Punkte unter dem Kreis verteilen sich gleichmäßig, nur entlang der Oberfläche (das Netz schrumpft nicht); Radius und Stärke in der Leiste; „Rand festhalten“ (Standard an, sonst gleiten Randpunkte entlang des Rands); mit anderen Masken geteilte Punkte bleiben immer stehen, Mittelpunkte auf X = 0, gespiegelt; ein Strich = ein Rückgängig-Schritt. Ab 0.24.0 **Netz aufräumen** (Knopf in der Leiste, ein Rückgängig-Schritt): verbindet gegenüberliegende lose Punkte, trennt von großen Vielecken Vierecke ab, führt halbe Schnitte durch den Viereck-Ring bis zum Rand weiter (oder löscht reine Kantenpunkte, Häkchen „lose Punkte löschen“), verschmilzt lose Punkte direkt neben einer Ecke und echte Doppelpunkte, legt Dreieckspaare zu Vierecken zusammen und glättet leicht; geteilte Punkte bleiben, gespiegelt. Übrige Nicht-Vierecke und sehr schmale Vierecke werden gelb markiert, „Pole zeigen“ hebt Punkte mit ≠ 4 Kanten hervor. Fläche, Kanten und Punkte liegen auf derselben Höhe über dem Original. **Spiegeln (links ↔ rechts)** wiederholt jede Änderung an X = 0 (Punkte an der Mitte bleiben dort). Das Netz wird auf die Form gelegt gezeichnet (jede Fläche unterteilt und entlang der Netz-Normale aufs Original projiziert). Jeder Schritt wird sofort gespeichert (`state.json` → `masks`) und **laufend nach Blender gespiegelt**: Ordner = Sammlung unter „Chisel Ordner“, Maske = Netz-Objekt darin (im Vordergrund, mit Drahtgitter). Masken-Objekte bleiben aus dem Viewer-Modell und den Statistiken heraus; nach „Version laden“ werden sie aus dem Projekt wiederhergestellt. REST: `GET/POST /api/masks`, `POST/DELETE /api/masks/mNNNN`. Der Malmodus bleibt als Ergänzung. |
| Masken für Agenten | `masks_list` | Ab 0.21.0: liest Ordnerbaum (Pfade wie `Gesicht/Auge L`, Origin, leere Ordner) und Masken (Pfad, Blender-Objekt, Farbe, Seite links/rechts/beide/Mitte aus Sicht des Modells, Maße, Fläche in cm², Objekt darunter, zusammenhängende Stücke, auf Wunsch die Geometrie) plus Hinweise auf Unklares (z. B. gespiegelte Maske mit beiden Seiten in einem „L“-Ordner). `scene_inspect` kennzeichnet Masken-Objekte mit `user_mask` und Ordnerpfad. Masken sind für Agenten **schreibgeschützt**: Schreibwerkzeuge (auch in `build`) lehnen Masken-Objekte und Ordner-Sammlungen ab. Beim Öffnen eines Projekts werden die Masken-Objekte aus dem Projekt nachgezogen. |
| Netz aus Maske | `mask_densify` | Ab 0.25.0: macht aus einer Maske ein echtes Netz – jede Viereck-Reihe wird nach ihrer längsten Kante passend zur Zielkante (`edge_mm`, z. B. 2 fürs Gesicht) unterteilt (grobe Bereiche werden fein, dichte bleiben, Nachbarn passen lückenlos), Dreiecke/Vielecke als Viereck-Ring gefüllt, jeder Punkt entlang der Netz-Normale aufs Original gelegt und auf der Oberfläche geglättet (Rand fest). Ergebnis: neues Objekt „<Maske> Netz“ in der Sammlung „Chisel Netze“ (ein früheres Netz derselben Maske wird ersetzt), die Maske bleibt unverändert. Im Viewer: Feld „Kante … mm“ + „Netz erzeugen“ in der Masken-Leiste. Tipp: vorher „Netz aufräumen“. Ab 0.27.0 **Ringe um Gliedmaßen**: Knopf „Ringe“ (Punkte pro Ring einstellbar), dann einen Strich quer über Arm, Bein oder Finger ziehen – der geschlossene Querschnitt unter dem Strich bekommt N gleichmäßig verteilte Punkte, der nächste Strich verbindet zur Röhre aus Vierecken (neue Maske über „+“ oder in der gewählten Maske, gespiegelt). **Gegenseite angleichen** baut die abgewandte Seite als Spiegelbild der angesehenen auf (repariert auseinandergelaufene Seiten); eine Warnung erscheint, sobald ein Schritt Spiegelpartner verliert. Ab 0.28.0 ist der Masken-Editor aufgebaut wie Blender: **Werkzeugleiste links** (Punkte, Ringe, Messer, Glätten, Loch füllen; Tasten 1–5), **Optionszeile oben** nur mit den Einstellungen des gewählten Werkzeugs plus Spiegeln/Rückgängig/Fertig, **Eigenschaften rechts** (Maske: Zähler und Spiegelpartner; Ordnen: Netz aufräumen, Gegenseite angleichen, Pole; Für Blender: Netz erzeugen) und **Statusleiste unten** mit dem, was Maus und Tasten gerade tun. Alle Tasten wie in Blender, siehe „Tastenkürzel im Masken-Editor“; Esc wechselt zurück zu „Punkte“. Die Animationsleiste ist im Full Mode ausgeblendet. Ab 0.29.1 wählt man unter den Ebenen die **Hauptnetz-Farbe** beim Bearbeiten (Grau = Standard, Dunkel, Ton); Zuschauen bleibt bei Ton. In der Darstellung „Licht“ kommt das Hauptlicht immer von der Kamera, die angesehene Seite ist also nie dunkel. **Loch füllen** im Editor: F (Maus auf dem Rand eines Lochs) oder Werkzeug 5 – vier klare Ecken mit passenden Seiten → Gitter, sonst Viereck-Ring um einen Mittelpunkt; der Außenrand wird abgelehnt; gespiegelt. |
| `object_visibility` | schreiben | Objekte aus- oder einblenden, ohne sie zu löschen. Ausgeblendete Objekte fehlen in Viewer, Renders und der `model.glb` der Checkpoints |
| `part_split` | schreiben | Markiertes Teil als eigenes Objekt abtrennen (z. B. Helm als eigenes Asset). Behält Material, UVs und Skelett-Gewichte, optional mit geschlossenen Öffnungen; einzeln exportierbar |
| `attach_to` | schreiben | Zubehör (Funkgerät, Helm-Halterung, Waffe, Rucksack) an die Figur hängen: starr am nächsten Knochen oder biegsam mit den Gewichten der Haut. Läuft im Viewer und im GLB mit |
| `models_scan` / `models_found` | lesen | Laufwerke nach lokalen KI-Modellen durchsuchen, Fundliste mit Status |
| `asset_backends` / `asset_generate` | lesen/schreiben | 3D-Generatoren lokal und in der Cloud, immer als Job. Eingabe: Prompt, Referenz, Bildpfad oder `image_id` aus `image_generate` |
| `image_models` / `image_generate` | lesen/schreiben | Bilder mit Stable Diffusion + LoRAs über das lokale ComfyUI (ab 0.31.0), als Job |
| `job_wait` / `job_status` / `job_cancel` | lesen | Lange Vorgänge. `build`, `mesh_modify` und `file_import` laufen mit `background: true` als Job |
| `version_list` / `version_checkpoint` / `version_restore` | lesen/schreiben | Versionen |
| `blender_python` | schreiben | Nur wenn erlaubt |

## Tastenkürzel im Masken-Editor (ab 0.29.0)

Belegt wie in Blender, damit niemand suchen muss. Die Statusleiste unter dem 3D-Fenster zeigt jeweils, was gerade gilt.
Ab 0.40.0 gibt es zwei sichtbare Modi wie in Blender, umschaltbar im Menü links in der Kopfleiste oder mit **Tab**:
**Objektmodus** (ganze Masken wählen und verändern) und **Bearbeitungsmodus** (Punkte, Kanten, Flächen einer Maske).

**Objektmodus** (Werkzeugleiste: Auswählen, Verschieben, Drehen, Skalieren, Duplizieren, Spiegeln)

| Taste | Wirkung |
|---|---|
| Klick / Umschalt + Klick | Maske wählen / dazu oder weg |
| A / Alt + A | alle / keine |
| G / R / S | gewählte Masken verschieben / drehen / skalieren; X, Y, Z sperrt eine Achse; Klick oder Enter übernimmt, Rechtsklick oder Esc bricht ab. Danach legen sich alle Punkte wieder auf die Form (wie Shrinkwrap). Wie in Blender zieht das keine Nachbarmaske mit: eine eingerastete Naht geht dabei auf |
| Umschalt + D | duplizieren, die Kopie hängt gleich an der Maus |
| Strg + M | an X spiegeln (auf die andere Seite des Modells) |
| M | in einen anderen Ordner verschieben |
| Strg + J | gewählte Masken zur aktiven verbinden; eingerastete Punkte werden dabei zu einem |
| X / Entf | gewählte Masken löschen |
| Strg + Z | letzten Schritt im Objektmodus rückgängig |
| Tab / Doppelklick | aktive Maske bearbeiten |

**Auswählen**

| Taste | Wirkung |
|---|---|
| 1 / 2 / 3 (Zahlenreihe) | wählen nach Punkt / Kante / Fläche (auch als Knöpfe in der Kopfleiste) |
| Klick auf einen Punkt, eine Kante oder Fläche | auswählen, je nach Modus (Klick ins Leere: nichts mehr gewählt); gewählte Kanten und Flächen sind orange |
| Umschalt + Klick oder Strg + Klick | dazu / wieder weg |
| Kante oder Fläche ziehen | verschieben (wie G) |
| Alt + Klick auf eine Kante | Kantenschleife (Umschalt + Alt + Klick: dazu) |
| A / Alt + A / Strg + I | alles / nichts / umkehren |
| B, dann ziehen | Rahmen (Umschalt + Ziehen wählt ab) |
| C, dann malen | Kreis; Mausrad = Größe, Umschalt = abwählen, Rechtsklick oder Esc = fertig |
| L | zusammenhängendes Stück unter der Maus |

**Bearbeiten** (alles bleibt auf der Form, mit „Spiegeln“ auch gegenüber)

| Taste | Wirkung |
|---|---|
| G | Auswahl verschieben, **X / Y / Z** sperrt eine Achse, **G G** gleitet entlang der Kanten; Klick oder Enter übernimmt, Rechtsklick oder Esc bricht ab |
| gewählte Punkte ziehen | wie G |
| S | skalieren um die Mitte der Auswahl |
| E | gewählte Randkante herausziehen |
| Strg + Rechtsklick | gewählte Randkante bis zur Maus ziehen – wiederholt ergibt einen Streifen |
| M | gewählte Punkte zusammenführen (in der Mitte) |
| J | zwei gewählte Punkte einer Fläche verbinden |
| X / Entf | gewählte Punkte löschen; im Modus Kante / Fläche nur die gewählten Kanten mit ihren Flächen bzw. die Flächen, Punkte bleiben, solange eine andere Fläche sie braucht (ohne Auswahl: was unter der Maus ist) |
| Punkt ziehen / Randkante ziehen / Klick auf Kante | verschieben / neues Viereck / neuer Punkt |
| Umschalt + Ziehen | glätten |
| K | Messer (Klicks setzen die Linie, Enter schneidet) |
| Strg + R | Ring-Schnitt über die Kante unter der Maus |
| F | Loch unter der Maus füllen |
| Strg + Z / Strg + Umschalt + Z (Strg + Y) | rückgängig / wiederherstellen |

**Ansicht und Werkzeuge**

| Taste | Wirkung |
|---|---|
| Werkzeugleiste | Auswählen, Verschieben, Ringe, Messer (K), Glätten, Loch füllen (F) |
| Verschieben (Werkzeug) | wie in Blender: an der Auswahl (im Objektmodus an den gewählten Masken) erscheinen Pfeile in Blenders Achsenfarben, X rot, Y grün, Z blau, und ein weißer Kreis. Am Pfeil ziehen verschiebt nur entlang dieser Achse, am Kreis frei; Loslassen übernimmt, Esc oder Rechtsklick bricht ab. Eine Linie in der Achsenfarbe zeigt die gesperrte Achse. Klicks daneben wählen weiter aus. Die Punkte legen sich danach wieder auf die Form, auf einem schrägen Dach gleitet ein Punkt beim Ziehen nach Z also auch etwas den Hang hinauf. |
| Esc | zurück zum Werkzeug „Auswählen“, dann Bearbeiten beenden |
| Tab | zurück in den Objektmodus (wie „Fertig“) |
| Bearbeiten | die anderen Masken treten blasser zurück, ihre Punkte bleiben Einrastziele |
| Einrasten | hat immer Vorrang, wie „Nächstes“ in Blender: Beim Ziehen eines Punkts, bei G, beim Ziehen von Kanten oder Flächen und bei E landet der bewegte Punkt, der einem Ziel auf dem Bildschirm am nächsten ist, genau darauf. Ziele sind die Punkte aller sichtbaren Masken (eigene verschmelzen beim Loslassen) und die Randkanten der anderen Masken, die dort einen Gegenpunkt bekommen. Punkte haben ein paar Pixel Vorsprung vor Kanten. Nur Sichtbares zählt, die Form unter der Maus erst, wenn nichts in Reichweite ist. Schon geteilte Punkte sind kein Ziel, damit nichts klebt. Mit gehaltener **Strg** wird nicht eingerastet. |
| H / Alt + H | nur diese Maske zeigen / alle wieder |
| Alt + Z | Röntgen: Punkte und Netz hinter der Form sichtbar und greifbar |
| Ziffernblock 1 / 3 / 7 (mit Strg: Gegenseite) | Ansicht vorne / rechts / oben |
| Ziffernblock 9 | Gegenseite der aktuellen Ansicht (hinten / links / unten, auch wenn der Browser Strg+Ziffer für Tabs nimmt) |
| Ziffernblock 4 / 6, 8 / 2 | Ansicht in 15°-Schritten nach links / rechts, oben / unten drehen |
| Ziffernblock 5 | orthografisch / perspektivisch umschalten |
| Ziffernblock , | auf die Auswahl zoomen (ohne Auswahl: ganze Maske) |
| Pos1 | ganzes Modell zeigen |
| Mausrad gedrückt / Rad | drehen / zoomen |

Geändert gegenüber früher: Das Messer liegt auf **K** (nicht mehr Strg), Loch füllen auf **F** (nicht mehr Alt), Löschen auf **X / Entf** (nicht mehr Rechtsklick), und zwei Punkte verbindet **J** (ein Klick wählt jetzt aus).

## Projekte und Versionen

- **Ein Projekt pro Kreation.** Jedes Projekt hat eigene Szene, Versionen, Anmerkungen und Referenzen (`Dokumente\Chisel\<Name>\`).
- Im Viewer oben **Projekt** wählen oder **+ Neues Projekt**. Agenten nutzen `project_list`, `project_new`, `project_open`. Beim Wechsel wird die aktuelle Szene gesichert und die des Zielprojekts in Blender geladen. Während laufender Jobs ist der Wechsel gesperrt; im Full Mode wird vorher gespeichert (nur bei Änderungen) und der Full Mode im neuen Projekt fortgesetzt. **Blender-Datei öffnen …** macht eine eigene .blend zum neuen Projekt.
- **Meilensteine:** `build`, Generator-Läufe, Importe, gespeicherte Checkpoints und deine eigenen Bearbeitungen. Einzelne Änderungen sind **Zwischenschritte**, sie liegen eingeklappt unter dem vorherigen Meilenstein (`+ n Schritte`) oder werden mit „Alle Zwischenschritte“ angezeigt.
- **Abzweigungen:** Jede Version kennt ihren Vorgänger. Nach einem Rücksprung zeigt die nächste Version „↳ abgezweigt von vXXXX“.
- Beim Start mit Oberfläche merkt sich Chisel das zuletzt offene Projekt, lädt dessen Szene aber erst, wenn du es im Viewer auswählst. Damit wird nichts überschrieben, was gerade in Blender offen ist.
- Bestehende Projekte aufteilen: `tools/split_project.py` kopiert einen Versionsbereich in ein neues Projekt. Die Quelle bleibt unverändert.

## Teile markieren

Im Viewer oben rechts **Markieren**: Das Modell steht in Ruhepose (in der gewählten Darstellung, z. B. MatCap), rechts daneben eine Ebenenliste wie in einem Bildprogramm:
- **Ebenen**: **+ Ebene** anlegen und selbst benennen (Helm, Tür, Dach, Klinge … was das Objekt hergibt). Doppelklick oder ✎ benennt um, das Farbfeld ändert die Farbe, × löscht, das Auge blendet die Ebene samt ihren Flächen aus, damit du darunter weitermalen kannst.
- **Objekte**: Bei mehreren Objekten lässt sich jedes per Auge ausblenden.
- **Pinsel**: linke Maus malt auf die gewählte Ebene, Größe per Regler.
- **Füllen**: ein Klick füllt das Teil bis zum nächsten Farbwechsel oder Knick der Form (Stiefelschaft, Helmrand, Taschenkante) oder bis zu einer anderen Ebene. Bei gleichem Muster auf beiden Seiten (Tarnhelm auf Tarnuniform) **Farbe ignorieren** anhaken. Läuft es zu weit, erst die Grenze mit dem Pinsel malen.
- **Radierer**, **Links und rechts gleich** (spiegelt jeden Strich), **Rückgängig**.
- Maus: Mausrad gedrückt dreht (auch außerhalb des Markierens), rechte Maus verschiebt, Rad zoomt.
- **Fertig** speichert eine Version „Teile markiert: …“. Der Agent sieht die Ebenen mit `parts_list` und färbt oder trennt sie nach ihrem Namen, ohne Grenzen zu raten.

## Referenzbilder

Im Viewer unter **Referenzen**: Bild hineinziehen, einfügen (Strg+V) oder auswählen, einen Kommentar schreiben, was der Agent übernehmen soll, und optional eine Ansicht wählen. Mit Ansicht erscheint das Bild:
- im Viewer halbtransparent hinter dem Modell, sobald du über das Achsensymbol in diese Ansicht springst,
- in Blender als Referenzbild in der Sammlung „Chisel Referenzen“ (nur in Achsenansicht sichtbar, wird nicht gerendert).

Agenten lesen erst die Kommentare (`references_list`, günstig) und holen das Bild nur bei Bedarf (`reference_get`).

## Lokale KI einrichten (ab 0.34.0)

Das Addon kommt ohne KI-Modelle. Das Einrichtungsskript baut die getesteten Modelle genau so auf, wie Chisel sie nutzt. Voraussetzung: eine NVIDIA-Grafikkarte mit aktuellem Treiber (für TRELLIS mit 8 GB) und Windows mit WSL (Ubuntu). Ohne WSL geht der Bild-Teil auch direkt unter Windows (siehe unten).

Im Addon-Ordner `setup\chisel_setup.cmd` doppelklicken, oder in WSL `bash chisel_setup.sh` ausführen. Zur Wahl stehen:

| Teil | Wofür | Download | Lizenz |
|---|---|---|---|
| ComfyUI + BiRefNet | Reiter „Bild“, Freisteller für TRELLIS | ~4 GB | GPL-3.0 / MIT |
| FLUX.2 [klein] 4B | Bildmodell, beste Vorlagen für 3D | ~12,5 GB | Apache 2.0 |
| TRELLIS | Bild zu 3D mit Farbe | ~7,5 GB | MIT |

Das Skript zeigt vorher, was es lädt und wohin, und fragt nach. Vorhandenes bleibt, wie es ist: Ein schon installiertes ComfyUI in WSL wird nicht verändert, nur fehlende Dateien kommen in seine Modellordner. Die Modelldateien liegen auf einem Windows-Laufwerk deiner Wahl, Code und Python-Umgebungen in WSL (`~/ComfyUI`, `~/chisel-models`). Bei TRELLIS fehlen bewusst nvdiffrast und der Gaussian-Rasterizer (nur nichtkommerziell) sowie kaolin. Grafikkarten der RTX-50-Reihe unterstützt TRELLIS mit PyTorch 2.4 noch nicht.

Für Agenten und Skripte: `chisel_setup.sh --check --json` meldet den Stand, `--models-dir D:\ChiselModels --comfyui --flux2 --trellis --yes` richtet ohne Rückfrage ein.

### Ohne WSL: Bilder direkt unter Windows (ab 0.35.0)

Fehlt WSL (oder eine Linux-Distribution), richtet `chisel_setup.cmd` den Windows-Weg ein: ComfyUI v0.37.0 mit eigener Python-Umgebung (uv, Python 3.13, PyTorch 2.14) in `%USERPROFILE%\ComfyUI`, dazu BiRefNet und auf Wunsch FLUX.2 klein. git ist nicht nötig, ComfyUI kommt als Zip vom getaggten Stand. Mit `--windows` wählst du diesen Weg auch, wenn WSL da ist. TRELLIS (3D aus Bildern) läuft weiter nur in WSL; dafür später `wsl --install` (Administrator, Neustart).

- `chisel_setup.cmd --windows --check --json` meldet `{"runtime":"windows","comfyui":…,"wsl":…,"trellis":"needs_wsl",…}`.
- `chisel_setup.cmd --windows --models-dir D:\ChiselModels --comfyui --flux2 --yes` richtet ohne Rückfrage ein. `--comfy-dir` wählt einen anderen ComfyUI-Ordner.

Beim **Anbinden** sucht Chisel erst in WSL, dann unter Windows: ComfyUI Desktop (App), ComfyUI Portable (`python_embeded`) und Ordner mit `main.py`, `comfy\` und eigener `venv`/`.venv` im Benutzerordner, in Dokumente, Desktop, Downloads und auf den Laufwerken (eine Ebene tief, Ordnername mit „comfy“). Der Viewer zeigt am Status, welcher Weg aktiv ist („bereit · WSL“ bzw. „bereit · Windows (portable)“), der Tooltip zeigt Ordner und Adresse. Für Agenten steht dasselbe in `image_models` (`runtime`, `kind`, `address`).

Fehlt WSL ganz, sagt `chisel_setup.cmd --trellis` das mit dem Befehl zum Nachholen (ab 0.34.1 auch, wenn Windows 11 nur den mitgelieferten `wsl.exe`-Platzhalter hat). Mit Argumenten wartet der Starter nie auf einen Tastendruck. Geprüft auf einem frischen Windows 11 (Hyper-V, ohne WSL und ohne Grafikkarte).

Danach im Viewer: **Generatoren** → Modellordner scannen → bei TRELLIS **Anbinden**; Reiter **Bild** → **ComfyUI anbinden**.

### Modelle im Viewer laden (ab 0.36.0)

Im Reiter **Bild** unter **Modelle laden** stehen die getesteten, frei lizenzierten Modelle mit Größe, Lizenz und Quelle, jeweils mit „vorhanden“ oder „fehlt“:

| Modell | Lizenz | Größe |
|---|---|---|
| FLUX.2 [klein] 4B (fp8, mit Text-Encoder und VAE) | Apache 2.0 | 12,4 GB |
| BiRefNet | MIT | 0,4 GB |
| Stable Diffusion XL 1.0 Base | CreativeML Open RAIL++-M (mit Nutzungsverboten, Anhang A) | 6,9 GB |

**Laden …** zeigt die Zieldateien und, falls die Lizenz Beschränkungen hat, einen Hinweis darauf. Erst nach dem Haken „Ich habe die Lizenz gelesen und akzeptiere sie“ startet **Lizenz akzeptieren und laden**. Chisel liefert keine Modelle aus: Es lädt sie von der Originalquelle (Hugging Face), in einer festen Version, und prüft danach die SHA-256-Prüfsumme; eine falsche Datei wird verworfen. Ein abgebrochener Download wird beim nächsten Mal fortgesetzt. Vorher prüft Chisel, ob auf dem Laufwerk genug Platz ist (plus 1 GB Reserve). Ziel sind die Modellordner des angebundenen ComfyUI auf einem Windows-Laufwerk; kennt ComfyUI eine Modellart nur innerhalb von WSL, nimmt Chisel den gleichnamigen Ordner neben den anderen (z. B. `D:\ComfyUI\models\background_removal`). Danach liest Chisel die Modelle neu ein. Welche Lizenz wann für welche Datei akzeptiert wurde, steht in `downloads.log` im Backends-Ordner.

Agenten sehen in `image_models` unter `downloads`, was fehlt, können aber keinen Download starten. Modelle mit nur nichtkommerzieller Lizenz (FLUX.2 klein 9B, FLUX.1-dev), Modelle hinter einer Anmeldung sowie Civitai-Modelle stehen bewusst nicht in der Liste. Fehlt ComfyUI ganz, öffnet **Noch kein ComfyUI? Einrichten …** das Einrichtungsskript in einem eigenen Fenster. Auch das Skript prüft seit 0.36.0 die Prüfsummen und lädt dieselben festen Versionen.

### Adressen und Ports: wer spricht mit wem

Alles läuft auf deinem eigenen PC. `127.0.0.1` ist dabei keine feste Adresse einer bestimmten Maschine, sondern bei jedem Nutzer „dieser Computer selbst“ (Loopback); von außen, aus dem Heimnetz oder dem Internet, ist darüber nichts erreichbar. Deshalb steht es fest im Code, wo Chisel nur mit sich selbst spricht.

| Dienst | Adresse | Port | Wie festgelegt |
|---|---|---|---|
| Chisel-Server (MCP + Viewer) | 127.0.0.1 | 8765 | Port in den Addon-Einstellungen änderbar; Anfragen mit fremdem Host-Header lehnt der Server ab |
| ComfyUI von Chisel | siehe unten | 8190–8199 | erster freie Port ab 8190; 8188 (ComfyUI-Standard) bleibt für ein ComfyUI, das du selbst startest |
| 3D-Generatoren (TRELLIS …) | – | – | laufen als Programm, ohne Netzwerk |

Die ComfyUI-Adresse ermittelt Chisel bei jedem Start in dieser Reihenfolge:
1. `"comfy_host"` in `imaging.json` (im Backends-Ordner von Chisel), falls von Hand gesetzt.
2. ComfyUI unter Windows: `127.0.0.1`.
3. ComfyUI in WSL mit Weiterleitung (WSL-2-Standard, auch `networkingMode=mirrored`): `127.0.0.1`, WSL reicht das an Linux durch.
4. ComfyUI in WSL, aber in `%USERPROFILE%\.wslconfig` steht `localhostForwarding=false`: die eigene Adresse der WSL-VM (`hostname -I`, z. B. `172.x.x.x`). Das ist ein virtuelles Netz nur zwischen Windows und WSL, nicht dein Heimnetz.

ComfyUI lauscht immer nur auf genau dieser Adresse, nie auf `0.0.0.0`. Welche Adresse gerade gilt und warum, steht in `image_models` unter `address` (`host`, `port`, `url`, `why`) und im Tooltip am Status im Bild-Reiter.

## Lokale KI-Modelle finden und anbinden

1. Im Viewer unter **Generatoren (lokale KI)** ein Laufwerk oder Ordner eintragen (z. B. `D:\`) und **Scannen**. Agenten können das mit `models_scan` auch, sollten aber vorher fragen, welche Laufwerke.
2. Gesucht wird nur nach **bekannten Modellen** (TripoSR, TRELLIS, Stable Fast 3D, InstantMesh, Hunyuan3D, dazu BiRefNet, SDXL, Ollama). Es wird keine Dateiliste weitergegeben. D: mit rund 3.500 Ordnern dauert etwa 1–2 Sekunden.
3. Gefundene Generatoren mit Vorlage zeigen **Anbinden**. Erst dein Klick legt sie unter `Dokumente\Chisel\backends\` an, denn ein angebundener Generator startet Programme auf deinem PC. Der Agent kann vorschlagen, aber nicht selbst anbinden. Lizenzgesperrte Modelle (z. B. Hunyuan3D in der EU) sind als „gesperrt“ markiert.
4. Danach steht der Generator in `asset_backends` und läuft über `asset_generate` als Job.

**TripoSG** (MIT, detaillierte Form ohne Farbe, ~2 min, ~690.000 Dreiecke, VRAM-Spitze ~7,9 GB auf 8 GB): Einrichtung in WSL unter `~/chisel-models` (Code-Klon, eigene Umgebung mit diffusers 0.32.2 und transformers 4.48.3 über der ComfyUI-Umgebung), Gewichte in `D:\AI\models\TripoSG`. Danach `texture_project` für scharfe Farben. Details: `docs/testbericht-2026-11-21-triposg.md`.

**TRELLIS** (ab 0.30.0; Microsoft TRELLIS-image-large, MIT; Form **mit Farbe**, ~1,5–2 min, davon ~45 s Laden; 0,5–0,9 Mio. Dreiecke): Code unter `~/chisel-models/TRELLIS`, eigene Umgebung `venv-trellis` (Python 3.10, PyTorch 2.4 + CUDA 11.8, xformers, spconv, utils3d), Gewichte in `D:\AI\models\TRELLIS-image-large` (3,3 GB) plus DINOv2 im Unterordner `torch_hub` (1,2 GB, Apache 2.0). Offiziell 16 GB Grafikspeicher – das Startskript lädt die Netze einzeln auf die Karte und gibt jedes nach seinem Schritt frei, so läuft es auf 8 GB (Spitze ~8 GB, kurz mit Auslagerung in den Arbeitsspeicher). Nur der Mesh-Decoder wird benutzt: nvdiffrast, der Gaussian-Rasterizer (beide nur nichtkommerziell) und kaolin werden nicht gebraucht; Freistellen mit BiRefNet in der ComfyUI-Umgebung. Anbinden im Viewer unter Generatoren nach „Modelle suchen“. Qualität: draft 8/8, normal 12/12, high 25/25 Schritte.

**RAM-Schutz:** Jeder lokale Generator wird beendet, wenn weniger als 2,5 GB RAM frei sind (`min_free_ram_gb` in der `backend.json`), auch der Linux-Prozess in WSL.

**TripoSR** läuft ohne ComfyUI-Server direkt aus Chisel: über `wsl.exe` mit der vorhandenen Python-Umgebung, BiRefNet stellt das Objekt frei. Erster Lauf ca. 50–75 s (davon ca. 35 s Laden), Ergebnis ca. 150.000 Dreiecke mit Vertex-Farben. Beim allerersten Lauf lädt TripoSR die kleine `config.json` des Bild-Encoders von Hugging Face.

Nach dem Generieren dreht Chisel das Modell automatisch so, dass die Seite aus dem Eingangsbild nach vorne (−Y) zeigt (Abgleich von 4 Renders mit dem Bild). `quality`: `draft`, `normal`, `high`.

Typische Nacharbeit nach einem Generator: `mesh_modify` mit `remove_small_parts` (Splitter weg), `decimate`, `shade_smooth`, dann Ausrichtung und Maße mit `object_transform`.

## Bilder erzeugen: Reiter „Bild“ (ab 0.31.0)

Oben neben dem Logo wechseln zwei Reiter den Arbeitsbereich: **3D** (wie bisher) und **Bild**. Im Reiter Bild entstehen Bilder mit Stable Diffusion, z. B. Konzeptbilder oder eine saubere Frontansicht als Eingabe für TRELLIS.

1. **ComfyUI anbinden** (einmal): Chisel sucht ComfyUI in WSL (`~/*/main.py` mit `comfy/` und eigener `.venv`) und liest dessen Bildmodelle und LoRAs ein, auch die Ordner aus ComfyUIs `extra_model_paths.yaml`. Es wird nichts heruntergeladen. Die Einstellung liegt in `Chisel\backends\imaging.json`.
2. **Modell, Prompt, „Nicht im Bild“, Größe, Qualität, Seed.** Qualität: Entwurf 14, Normal 25, Hoch 40 Schritte. Die Größen passen zum Modell (SDXL 1024er, SD 1.5 512er). Seed leer = zufällig.
3. **LoRAs mit Schaltern:** Jede gefundene LoRA hat einen Ein/Aus-Schalter und einen Stärke-Regler. Chisel liest aus der Datei selbst, für welches Grundmodell sie gemacht ist (Breite der Cross-Attention: 768 = SD 1.5, 1024 = SD 2, 2048 = SDXL), also unabhängig vom Dateinamen. Passt eine LoRA nicht zum gewählten Modell, ist sie ausgegraut. Auslöser-Wörter aus den Metadaten lassen sich mit einem Klick in den Prompt setzen. **+ LoRA hinzufügen** nimmt einen Ordner oder eine `.safetensors`-Datei (dann deren Ordner) dazu.
4. **Ergebnis:** großes Bild mit allen Einstellungen, darunter **Als Referenz** (legt es als Projekt-Referenz an, damit Agenten es sehen), **3D erzeugen** (mit TRELLIS oder einem anderen angebundenen Bild-zu-3D-Generator), **Neuer Seed**, **Einstellungen übernehmen**, **Löschen**. Der Verlauf zeigt alle Bilder des Projekts.

5. **Embeddings (ab 0.31.2):** Textual Inversions wie CharTurner oder PlanIt gehören nach `D:\ComfyUI\models\embeddings` (oder in einen mit „+ LoRA hinzufügen“ angegebenen Ordner). Jedes hat einen Schalter, eine Stärke und die Wahl „Prompt“ oder „Nicht im Bild“, z. B. für Negativ-Embeddings. Chisel setzt es als `embedding:name` an den Anfang des gewählten Textes. Das Grundmodell liest Chisel aus den Vektoren: 768 = SD 1.5, 1024 = SD 2, `clip_g` = SDXL. `.pt`-Dateien lädt ComfyUI mit `weights_only=True`, also nur Tensoren, kein Code aus der Datei.
6. **Sampler (ab 0.31.2):** aufklappbar unter den LoRAs: Schritte, CFG, Clip Skip, Sampler, Scheduler, je Modell und Projekt, mit „Vorgabe“ zurück. Modelle mit „Lightning“, „Turbo“, „Hyper“, „DMD2“ im Namen bekommen automatisch 4/6/8 Schritte, CFG 2 und DPM++ SDE Karras, „LCM“-Modelle CFG 1,5 und den LCM-Sampler. Mit den normalen Einstellungen kämen bei diesen Modellen verbrannte Bilder heraus. Clip Skip 2 brauchen viele SD-1.5-Modelle und -LoRAs.

7. **FLUX.2 [klein] 4B (ab 0.32.0):** Black Forest Labs, **Apache 2.0**, 4 Schritte. Nötig sind drei Dateien in ComfyUIs Ordnern:
   - `diffusion_models/flux-2-klein-4b-fp8.safetensors` (4,07 GB, black-forest-labs/FLUX.2-klein-4b-fp8)
   - `text_encoders/qwen_3_4b.safetensors` (8,04 GB, Comfy-Org/Flux-2-Klein-4B, Qwen3-4B, Apache 2.0)
   - `vae/flux2-vae.safetensors` (0,34 GB, Comfy-Org/Flux-2-Klein-4B)

   Chisel erkennt die drei zusammen und baut den FLUX.2-Ablauf von ComfyUI nach (UNETLoader, CLIPLoader `flux2`, Flux2Scheduler, CFGGuider mit CFG 1). Flux-LoRAs laden nur aufs Modell. Flux.1-LoRAs passen nicht zu FLUX.2 und werden ausgegraut. Bei CFG 1 wirkt „Nicht im Bild“ nicht.

   Gemessen auf der RTX 2060 SUPER (8 GB), 1024 × 1024: 69 s mit frisch gestartetem ComfyUI, danach **22 s pro Bild**. VRAM ca. 4,3 GB. Gegenüber SDXL: Objekte stehen exakt frontal und mittig auf schlichtem Hintergrund, und ein Turnaround-Prompt liefert dieselbe Figur von vorne, von der Seite und von hinten. Dafür erfindet FLUX.2 gern Schriftzüge in den Ecken, „no text“ in den Prompt schreiben.

   **Speicher:** Bis 0.32.x brachen Kaltstarts von FLUX.2 zeitweise mit „HostBuffer.read_file_slice failed“ ab. ComfyUI las die Modelle über gepinnten Speicher direkt von D:, und das scheitert über WSLs 9p-Laufwerk. Ab 0.33.0 startet Chisel ComfyUI mit `--disable-pinned-memory`, einstellbar über `comfy_args` in `imaging.json`. Drei Kaltstarts liefen damit durch, in 43–52 s statt 69 s. Der freie RAM blieb ab dem zweiten Lauf über 11 GB, vorher sank er auf 2–2,5 GB.

8. **Ansichtsblatt für 3D (ab 0.33.0):** Der Haken **„Ansichtsblatt (vorne, Seite, hinten) für 3D“** hängt einen Turnaround-Text an den Prompt und nimmt das breiteste Format des Modells. Unter dem Bild nimmt **„3D erzeugen“** mit dem Haken **„alle Ansichten“** das Blatt auseinander: freistellen, große getrennte Formen von links nach rechts als Ansichten, Schrift und Kleinkram verwerfen. Dann rechnet TRELLIS mit allen Ansichten (Mehrbild-Modus). Der Haken erscheint nur bei Generatoren, die mehrere Ansichten nehmen (`views` in `asset_backends`). Agenten: `image_generate(sheet=true)`, dann `asset_generate(image_id, sheet=true)`, oder einzelne Ansichten mit `extra_image_ids` / `extra_reference_ids`.

   Getestet mit FLUX.2 klein:
   - **Figur (Krieger):** Die drei Ansichten passen zusammen. Rückseite und Profil stimmen dann viel besser als nur mit der Frontansicht.
   - **Handkarre:** Die Ansichten widersprachen sich, mal ein Griff, mal zwei, die Räder verschieden. Das Modell wurde dadurch zerrissen, nur mit der Frontansicht war es stimmig.

   Also **erst das Blatt ansehen** und „alle Ansichten“ nur nutzen, wenn die Ansichten übereinstimmen.

   Nachtest mit genauer Beschreibung, Handkarre mit „exactly two wheels on one axle“, „exactly two handle poles“ usw., 3 Seeds:
   - **Ansichten:** stimmig, die Modelle mit allen Ansichten sind nicht mehr zerrissen.
   - **Gewinn:** gegenüber nur der Frontansicht klein, einmal verschwanden erfundene Griffe.
   - **Räder:** Alle sechs Modelle hatten **vier statt zwei Räder**. FLUX zeichnet als mittlere „Seitenansicht“ meist eine zweite Frontansicht, und daraus sieht TRELLIS die Tiefe nicht.

   Zahlen und Teile genau zu beschreiben hilft also. Eine echte Seitenansicht im Blatt fehlt aber noch.

   **Wann welches Bild als Vorlage (ab 0.33.2):**
   - **Figuren und Kreaturen:** Ansichtsblatt mit „alle Ansichten“. Vorne, Seite und hinten sind bei ihnen eindeutig, und die Ansichten passen meist zusammen.
   - **Flache oder lange Objekte** (Waffen, Werkzeug, Schilde, Schilder): ein **einzelnes, sauberes Seitenprofil** auf hellem Grund, ohne Blatt. Bei einer Pistole zeichnete FLUX.2 im Blatt zweimal das Profil und eine erfundene Rückseite. Auch ausdrücklich benannte Ansichten (Profil, Mündung, oben) passten in Größe und Lage nicht zusammen. Aus dem Profil allein baute TRELLIS dagegen in 102 s eine stimmige Pistole mit realistischer Dicke. Nur die nie gesehene Seite war zu hell gefärbt; das richtet `texture_project` danach.
   - **Inspiration:** Das Blatt bleibt für alle Formen nützlich, um eine Idee von mehreren Seiten zu sehen. Als 3D-Vorlage ist es aber nur bei stimmigen Ansichten verlässlich.

   Modelle im Vergleich, gleiche Prompts und Seeds: **FLUX.2 klein** hält sich am genauesten an den Prompt (Ansicht, Anzahl der Teile, heller Grund) und ist deshalb die beste Wahl für 3D-Vorlagen. **DreamShaper XL Turbo** macht schönere, detailreichere Bilder bei gleicher Zeit (warm ca. 19 s), wählt aber eigene Blickwinkel, Schatten und Hintergründe und erfindet Teile. Für Konzeptbilder ist es gut, als Vorlage weniger. Ein vollständiges SDXL-Checkpoint gehört nach `models\checkpoints`, nicht nach `diffusion_models`.

Ob eine Datei zu welchem Grundmodell gehört, entscheiden ihre Tensoren, nicht die Metadaten: Uploads tragen dort oft Falsches. Die Flux-Version von „Character Design“ ist z. B. als „sd_1.5“ markiert und wird trotzdem als Flux erkannt.

Modell, LoRA- und Embedding-Schalter, Stärken, Sampler, Größe, Qualität und Prompt merkt sich jedes Projekt (`images/settings.json`). Agenten nutzen dasselbe über `image_models` und `image_generate`; mit `asset_generate(image_id=…)` wird ein Bild zum 3D-Modell.

**Grafikkarte und Speicher:** Chisel startet ComfyUI ohne Oberfläche auf Port 8190, oder dem nächsten freien bis 8199. Ein eigenes ComfyUI auf 8188 bleibt unberührt. Chisel beendet nur ein ComfyUI, das es mit seiner eigenen Pfad-Datei gestartet hat. Ein zweites Chisel, etwa ein Testserver, kommt sich damit nicht in die Quere. Es beendet ComfyUI nach 3 Minuten ohne Bild und sofort, wenn ein 3D-Generator die Grafikkarte braucht. Es rechnet immer nur ein Modell auf der GPU. Der RAM-Schutz bricht bei weniger als 2 GB freiem RAM ab. Gemessen mit SDXL 1024 × 1024 auf einer RTX 2060 SUPER (8 GB): Lauf mit frisch gestartetem ComfyUI 55–75 s, davon ca. 30 s Modell laden. Gerechnet wird mit ca. 1,5 Schritten/s; läuft ComfyUI schon, fällt das Laden weg (nicht als Ganzes gemessen). VRAM ca. 4 GB. Der freie RAM sank im Test von 11,5 auf 3,4 GB, solange ComfyUI lief.

**TRELLIS-Speicher (ab 0.31.1):** Bis 0.31.0 lief der Grafikspeicher im Mesh-Schritt auf 8-GB-Karten in den Arbeitsspeicher über. PyTorch reservierte 12,7 GB für eine Spitze von 8,2 GB, und schon freigegebene Netze blieben auf der Karte. Der RAM-Schutz brach den Lauf darum öfter ab, vor allem mit offenem Browser. Jetzt nutzt das Startskript wachsende Speicherblöcke (`PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True`) und räumt freigegebene Netze wirklich ab. Gemessen am selben Bild (21.698 Zellen, 1,04 Mio. Dreiecke): Überlauf 6,0 → 0,2 GB, tiefster freier Windows-RAM 5,7 → 11,0 GB, Mesh-Schritt 6,1 → 1,8 s, gleiches Ergebnis.

**Große Modelle (ab 0.33.1):** Ab etwa 19.000–25.000 Zellen reicht die Karte im Mesh-Schritt trotzdem nicht. Mit `expandable_segments` gibt es unter WSL dann einen Abbruch („CUDA driver error: device not ready“), statt dass der Speicher in den RAM überläuft. Das Startskript speichert darum vor dem Mesh-Schritt das Zwischenergebnis (wenige MB). Bei diesem Fehler ersetzt es sich selbst durch einen frischen Prozess mit PyTorchs normaler Speicherverwaltung und lädt dort nur den Mesh-Decoder. Der Lauf wird dadurch etwa 20 s länger, und ein Teil liegt kurz im RAM, statt abzubrechen. Getestet mit 18.719, 22.122 und 25.333 Zellen: alle fertig, 0,64–0,88 Mio. Dreiecke.

## 3D-Generatoren (eigene)

Siehe `chisel_mcp/example_backends/README.md`. Kurz: Ein lokaler Generator ist ein Ordner mit `backend.json` (Befehl, Eingaben, VRAM, Lizenz, gesperrte Regionen) in `Dokumente\Chisel\backends`. Jeder läuft als eigener Prozess, immer nur einer gleichzeitig auf der GPU. Meshy und Tripo werden aktiv, sobald ein API-Key eingetragen ist. Der mitgelieferte `demo_blockout` ist kein KI-Modell, sondern testet nur die Pipeline.

## Projektordner

```
Chisel/default/
  state.json         Versionen, Anmerkungen, Referenzen
  versions/v0001/    scene.blend, model.glb, thumb.png
  references/        r0001.png (+ Original)
  generated/         Ausgaben der Generatoren
  images/            i0001.png …, images.json (Prompt, Modell, LoRAs, Seed), settings.json
  renders/           Bilder von render_preview
  exports/           Dateien von file_export
Chisel/backends/     eigene Generatoren
```

## Sicherheit

- Lauscht nur auf `127.0.0.1` und akzeptiert nur die Hosts `localhost`, `127.0.0.1` und `host.docker.internal`. Fremde `Origin`-Header werden abgelehnt (Schutz vor DNS-Rebinding).
- Optionales Token für MCP, REST und Viewer (`?token=`).
- `blender_python` ist standardmäßig aus. `asset_generate` ist als „open world“ gekennzeichnet, weil Cloud-Backends ins Internet gehen.
- Der Viewer lädt three.js von `cdn.jsdelivr.net`.

## Aufbau des Codes (ab 0.26.0)

| Ort | Inhalt |
|---|---|
| `chisel_mcp/server.py`, `project.py`, `jobs.py`, `dispatch.py` | HTTP/MCP-Server, Projektdaten (`state.json`), Hintergrund-Jobs, Hauptthread |
| `chisel_mcp/tools/` | Werkzeugkatalog: `base.py` (Tool-Typ, Schemabausteine), `run.py` (Aufruf, LOCKED, Masken-Schutz, Checkpoints), `helpers.py` (Jobs), `catalog_*.py` je Thema (Szene, Masken, Modell, Textur, Teile, Rig, Bearbeiten, Prüfen, Laufzeit). Die Reihenfolge der Kataloge ist die Reihenfolge, die Agenten sehen. |
| `chisel_mcp/ops/` | alles mit `bpy` nach Thema: `base`, `inspect`, `create`, `modify`, `sculpt`, `materials`, `files`, `render`, `references`, `versions`, `annotations`, `script`, `generated`, `projects`, `face_front`. `blender_ops.py` reicht alle Namen weiter (alte Importe bleiben gültig). |
| `chisel_mcp/*.py` (Fachmodule) | `merging`/`seam_band`, `remesh`, `cutting`, `fitting`, `retopo`, `normal_bake`, `texturing`, `part_regions` (Teil-Erkennung, Teil-Attribut), `marking`, `segment`, `mask_objects`, `mask_mesh`, `animation`, `shaping`, `backends`, `discovery` |
| `chisel_mcp/viewer/` | `app.js` (Einstieg), `js/` (29 ES-Module, `js/masks/` = Masken-Editor), Regeln in `viewer/js/README.md` |

## Test und Build

Der Smoke-Test legt Objekte an und stellt Versionen im **aktuellen Projekt** des Servers wieder her. Darum nur gegen einen Test-Server ohne Fenster mit eigenem Projektordner (gegen ein offenes Blender verweigert er sich ohne `--live`):

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b --factory-startup --python "$HOME\Documents\Blender addon\run_headless.py" -- --port 8766 --project "$env:TEMP\chisel-smoke" --fresh
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\5.2\python\bin\python.exe" "$HOME\Documents\Blender addon\tests\smoke_test.py" http://127.0.0.1:8766
```

Der Masken-Abgleich prüft, dass der Viewer die Masken **genau so zeichnet, wie Blender sie hat** (gegen denselben Test-Server). Er legt Testmasken mit den schwierigen Fällen an (gebogene Vierecke, Viereck mit 1-3-Teilung, N-Ecke mit Punkten auf einer Kante, zufällige N-Ecke, Spiegelung, gemeinsame Punkte), öffnet den echten Viewer in einem Edge ohne Fenster und vergleicht jeden Punkt der gezeichneten Flächen und Linien mit den Maskenobjekten aus Blender (`/api/masks/blender`), in beide Richtungen. Grenze 0,001 mm; Exit 0 = identisch. Vor jedem Release laufen lassen:

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\5.2\python\bin\python.exe" "$HOME\Documents\Blender addon\tests\mask_parity_test.py" http://127.0.0.1:8766
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.2\blender.exe" -b --factory-startup --command extension build --source-dir "$HOME\Documents\Blender addon\chisel_mcp" --output-dir "$HOME\Documents\Blender addon\dist"
```

## Noch offen

- Meshy- und Tripo-Adapter ohne API-Key nicht live getestet
- Vorschau-GLB unter 512 KB für den Workspace-Chat
- A/B-Vergleich im Viewer, three.js zum Mitliefern für Offline-Betrieb

## Lizenz

Chisel steht unter der **GNU Affero General Public License v3.0 oder später** (`AGPL-3.0-or-later`), Volltext in [`LICENSE`](../LICENSE). Copyright (C) 2026 danny and Chisel contributors.

Kurz: Du darfst Chisel nutzen, verändern und weitergeben, auch kommerziell, solange abgeleitete Fassungen unter derselben Lizenz bleiben. Weil Chisel ein Server ist (MCP-Endpunkt und Viewer über HTTP), gilt das auch, wenn jemand eine veränderte Fassung anderen über ein Netzwerk anbietet: Dann muss er deren Quellcode bereitstellen. Die AGPL-3.0 ist mit Blenders GPL vereinbar.

Nicht Teil von Chisel und nicht mitgeliefert: KI-Modelle, ComfyUI, TRELLIS und andere Programme, die Chisel findet, einrichtet oder lädt. Für sie gelten ihre eigenen Lizenzen (siehe die Tabellen oben); was du lädst, bestätigst du beim Download selbst. Der Viewer lädt three.js (MIT) und three-mesh-bvh (MIT) von cdn.jsdelivr.net.

</details>
