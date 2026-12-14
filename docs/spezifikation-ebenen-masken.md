# Spezifikation: Full Mode mit Origin, Ordnern und Masken-Netzen

Stand: 25.11.2026 · Idee und Entscheidungen: Owner · aufgeschrieben von Claude · **Teil 1 gebaut (0.19.0–0.19.3), Teil 2 gebaut (0.20.0)**

## Warum
Das automatische Markieren von Teilen per KI hat sich nicht bewährt. Bildmodelle (qwen, aber auch Claude) setzen Rechtecke, und Rechtecke treffen keine Formen. Am Kopf kamen höchstens etwa 74 % richtig heraus. SAM 2 hilft bei Kleidung, nicht aber bei glatten Körpern. Benennen klappt lokal dagegen fehlerfrei.

Daher gilt jetzt: **Der Nutzer legt Teile und Grenzen selbst fest**, mit einem Werkzeug, das das schnell und intuitiv macht. Die KI-Schnittstelle `segment_view` / `segment_apply` bleibt für Agenten bestehen. Die eingebaute lokale Kette (`tools/local_segment.py`, Beispielbilder) ist entfernt und liegt unter `archiv/lokale-segmentierung/`.

## 1. Ansicht: Origin (Detailansicht)
- Der **Full Mode** bekommt eine eigene, schlanke Oberfläche. Die Einstellungen aus „Zuschauen“ (Versionen, Notizen, Referenzen …) braucht es dort nicht.
- **Rechtsklick ohne Ziehen** öffnet das Menü **Origin**. **Rechts ziehen** verschiebt die Ansicht weiterhin.
  - **Origin setzen:** Die angeklickte Stelle am Modell wird der Drehpunkt. Die Kamera gleitet so, dass er mittig ist, und Drehen und Zoomen laufen um ihn herum.
  - **Origin ausblenden ↔ einblenden:** Vorübergehend zurück zur Gesamtansicht. Der Punkt bleibt gemerkt.
  - **Origin löschen:** löscht den zugehörigen Ordner (siehe 2).
- Der Origin ist ein **sichtbarer Punkt** und wird **pro Projekt gespeichert**.

## 2. Ordner (rechte Seite, Ebenen-System)
- **Origin setzen erzeugt einen Ordner.** Ist ein Ordner ausgewählt, entsteht ein **Unterordner** darin.
- **Ein Name ist Pflicht.** Der vorgeschlagene Name „Neuer Ordner“ wird abgelehnt, ohne eigenen Namen wird nichts angelegt. Das verhindert Chaos und sorgt dafür, dass **jedes Teil sofort richtig benannt** ist, ohne KI.
- **Jeder Ordner hat seinen eigenen Origin.** Ein Klick auf einen Ordner bringt die Kamera zu dessen Punkt.
- **Die Hierarchie geht immer nach oben.** Ein Unterordner gehört immer zu seinem Oberordner (Augen gehören zu Kopf). Beliebig viele Ordner sind erlaubt.
- **Löschen** immer mit Sicherheitsabfrage. Ein Unterordner kann **allein** gelöscht werden, ein Oberordner löscht **alle Unterordner mit**.
- **Das Hauptnetz** (Original) ist selbst eine Ebene: **ausblenden** und **Transparenz 0–100 %**.

## 3. Masken
- Ein Ordner kann **mehrere Masken** enthalten, zum Beispiel „Augen“ → „Auge links“ und „Auge rechts“. Auch Masken haben einen Namen: vorgeschlagen wird „<Ordner> 1“, änderbar (Owner, 25.11.).
- **Eine Maske ist ein eigenes Netz**, das auf der Oberfläche des Originals liegt.
- **Die Farben bleiben das Wichtige:** Was das Masken-Netz auf dem Original abdeckt, ist die gefärbte Fläche dieser Maske. Die Grenzen sind damit sauber und vom Nutzer bestimmt.
- **Die Masken werden echte Blender-Objekte.** Entschieden (Owner, 25.11.): Ordner werden Sammlungen, Masken werden Objekte darin, sodass die Struktur im Outliner der im Viewer entspricht. Das Original lässt sich ausblenden, um nur die Masken zu sehen.
- **Das Masken-Netz ist teilweise schon das fertige Netz.** Danach prüfen wir, ob wir mit diesen sauberen Farben dort ansetzen können, wo der KI-Automatismus nicht weiterkam: Retopologie mit Schleifen an den Teilgrenzen, Dichte pro Teil, Gesicht.

## 4. Masken-Netz bearbeiten (wie in Illustrator, auf der Oberfläche)
Das Netz **klebt immer am Original** wie bei Speedretopo, nur intuitiver. Jeder Punkt gleitet auf der Oberfläche.

| Aktion | Wirkung |
|---|---|
| **4 Punkte** auf die Oberfläche klicken | erstes Viereck einer neuen Maske |
| **Randkante nach außen ziehen** | neues Viereck an dieser Kante, so wächst das Netz |
| Klick auf eine **Kante** | neuer Punkt auf der Kante |
| Punkt **ziehen** | Punkt gleitet auf der Oberfläche |
| Klick auf **zwei gegenüberliegende Punkte** | neue Verbindung, das Viereck wird geteilt |
| **Rechtsklick auf einen Punkt** | Punkt löschen |
| **Zwei Punkte aufeinanderziehen** | Punkte verschmelzen (schneller als ein Menü) |

- **Vorerst nur Vierecke.**
- **Spiegeln** ist eine wichtige Einstellung, vorerst **immer links ↔ rechts** an der Mittelebene. Jede Änderung auf einer Seite passiert live auf der anderen. Weitere Achsen kommen bei Bedarf aus der Praxis.

## Entscheidungen zum Bau (25.11.2026)
- **Speicherformat:** Ordner und Masken stehen im Projekt (`state.json` → `folders`, `masks`). Eine Maske speichert Punkte (Blender-Welt), Flächen (Punktlisten) und zu jedem Punkt den Spiegelpartner (`mir`). Die Daten gehören zum Projekt, nicht zu einer Version; nach „Version laden“ werden die Blender-Objekte aus dem Projekt wiederhergestellt. Rückgängig im Werkzeug: Strg+Z (bis 100 Schritte pro Maske).
- **Übertragung zu Blender:** laufend, nach jedem abgeschlossenen Schritt (Owner). Ordner = Sammlung unter „Chisel Ordner“, Maske = Objekt mit Eigenschaft `chisel_mask`. Masken bleiben aus dem Viewer-Modell (GLB) und aus `mesh_objects()` heraus.
- **Malmodus:** bleibt als Ergänzung (Owner).
- **Flächen:** Das Werkzeug legt Vierecke an. Ein Punkt auf einer Kante macht die Nachbarflächen vorübergehend zu Vielecken, bis man ihn mit einem gegenüberliegenden Punkt verbindet; die Leiste zeigt „n keine Vierecke“.
- **Spiegeln:** Punkte näher als ~1 % der Modellgröße an X = 0 werden Mittelpunkte (X bleibt 0). Gespiegelte Punkte werden auf die Oberfläche gelegt, bei unsymmetrischen Modellen weichen sie darum leicht vom exakten Spiegelbild ab. Ein erstes Viereck über der Mitte wird ohne Spiegelbild angelegt.

## Noch offen
- Anschluss an `part_retopo`: Grenzen bzw. Dichte aus den Masken statt aus `chisel_part_user` (die Masken-Fläche als gefärbte Fläche aufs Original übertragen).
