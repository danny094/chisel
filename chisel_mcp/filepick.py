# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""The file chooser of the viewer's "Blender-Datei öffnen": a browser page cannot see paths on disk, so the server
(which runs on the person's computer) lists folders and .blend files for the viewer's own dialog. A system file
window started from Blender would open behind the browser (Windows keeps background processes from coming to the
front), so Chisel does not use one. Lists only folders and .blend files; reads nothing else."""

import json
import os
import string
import time
from pathlib import Path

MAX_ENTRIES = 3000
RECENT = "recent_blend_dirs.json"


def _places(projects_root):
    home = Path.home()
    out = []
    for label, p in (("Dokumente", home / "Documents"), ("Desktop", home / "Desktop"),
                     ("Downloads", home / "Downloads"), ("Benutzerordner", home)):
        if p.is_dir():
            out.append({"name": label, "path": str(p)})
    if os.name == "nt":
        for letter in string.ascii_uppercase:
            drive = Path(f"{letter}:\\")
            if drive.exists():
                out.append({"name": f"Laufwerk {letter}:", "path": str(drive)})
    else:
        out.append({"name": "/", "path": "/"})
    return out


def recent(projects_root):
    try:
        dirs = json.loads((Path(projects_root) / RECENT).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [d for d in dirs if Path(d).is_dir()][:8]


def remember(projects_root, folder):
    dirs = [str(folder)] + [d for d in recent(projects_root) if d != str(folder)]
    try:
        (Path(projects_root) / RECENT).write_text(json.dumps(dirs[:8], ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def browse(projects_root, folder=None):
    """One folder: its subfolders and .blend files, plus the places to jump to."""
    rec = recent(projects_root)
    start = Path(folder) if folder else Path(rec[0]) if rec else Path.home() / "Documents"
    if not start.is_dir():
        start = Path.home()
    start = start.resolve()
    dirs, files = [], []
    try:
        with os.scandir(start) as it:
            for e in it:
                if len(dirs) + len(files) >= MAX_ENTRIES:
                    break
                if e.name.startswith((".", "$")):
                    continue
                try:
                    if e.is_dir(follow_symlinks=False):
                        dirs.append({"name": e.name, "path": e.path, "kind": "dir"})
                    elif e.name.lower().endswith(".blend") and e.is_file():
                        st = e.stat()
                        files.append({"name": e.name, "path": e.path, "kind": "blend", "size": st.st_size,
                                      "modified": time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime))})
                except OSError:
                    continue
        error = None
    except OSError as err:
        error = str(err)
    dirs.sort(key=lambda d: d["name"].lower())
    files.sort(key=lambda f: f["name"].lower())
    parent = str(start.parent) if start.parent != start else None
    return {"dir": str(start), "parent": parent, "entries": dirs + files, "error": error,
            "places": _places(projects_root), "recent": [{"name": Path(d).name or d, "path": d} for d in rec]}
