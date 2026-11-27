# Eigene 3D-Generatoren anbinden

Ein lokaler Generator ist ein Ordner mit einer `backend.json`. Chisel sucht in:

1. `Dokumente\Chisel\backends\<name>\backend.json` (oder dem Ordner aus den Addon-Einstellungen / `--backends`)
2. diesem Ordner (`example_backends`, enthält nur den Test-Generator `demo_blockout`)

Jeder Generator läuft als eigener Prozess. Dadurch kann jedes Modell seine eigene Python-, PyTorch- und CUDA-Umgebung haben. Es lädt immer nur **ein** lokales Modell gleichzeitig.

## backend.json

```json
{
  "id": "triposr",
  "name": "TripoSR",
  "inputs": ["image"],
  "outputs": ["mesh"],
  "vram_gb": 6,
  "typical_seconds": 15,
  "license": "MIT",
  "regions_excluded": [],
  "command": ["C:/KI/TripoSR/venv/Scripts/python.exe", "C:/KI/TripoSR/run.py", "{image}",
              "--output-dir", "{out_dir}", "--model-save-format", "glb"],
  "timeout_s": 600
}
```

| Platzhalter | Wert |
|---|---|
| `{prompt}` | Text-Prompt des Agenten |
| `{image}` | Pfad zum Eingabebild (Referenz oder `image_path`) |
| `{out_dir}` | Leerer Ordner. Der Generator muss hier **eine** Modelldatei ablegen (.glb, .gltf, .obj, .fbx, .stl, .ply) |
| `{seed}` | Zufallswert |
| `{backend_dir}` | Ordner der `backend.json` |
| `{python}` | Python von Blender (nur für einfache Skripte ohne eigene Pakete) |

- Modelldateien müssen der üblichen Konvention folgen: **Y zeigt nach oben** (Standard bei GLB/glTF und OBJ). Blender rechnet beim Import auf Z-oben um.
- Exit-Code 0 bedeutet Erfolg. Jede Zeile auf stdout erscheint als Fortschritt im Viewer.
- `typical_seconds` steuert die Fortschrittsanzeige. `timeout_s` bricht hängende Läufe ab.
- `regions_excluded` (zum Beispiel `["EU", "UK", "KR"]`) blendet den Generator aus, wenn die eingestellte Region passt. Die Region steht in den Addon-Einstellungen oder in `--region`.

Das Befehlsbeispiel für TripoSR ist eine Vorlage. Die genauen Argumente stehen in der README des jeweiligen Modells.

## Cloud

- **Meshy:** API-Key in den Addon-Einstellungen oder als Umgebungsvariable `MESHY_API_KEY`
- **Tripo:** API-Key in den Addon-Einstellungen oder als Umgebungsvariable `TRIPO_API_KEY`

Beide verbrauchen Guthaben beim Anbieter. Die Adapter folgen der öffentlichen API-Doku, sind aber ohne Key nicht live getestet.
