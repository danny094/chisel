# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""What the viewer's start screen keeps about the projects, next to them in the projects folder: when each was last
opened, which are archived (hidden from the overview, nothing is moved) and which Blender folders the person linked
(they stay where they are; a .blend from there becomes a project from a working copy, like "Blender-Datei öffnen").
Deleting a project removes its folder in the projects folder; a linked Blender original is never touched."""

import json
import shutil
import threading
import time
from pathlib import Path

from .project import list_projects, safe_project_name

SHELF_FILE = "start_shelf.json"
_lock = threading.Lock()


def _load(root):
    try:
        data = json.loads((Path(root) / SHELF_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    return {"opened": dict(data.get("opened") or {}), "archived": list(data.get("archived") or []),
            "linked": list(data.get("linked") or [])}


def _save(root, data):
    try:
        (Path(root) / SHELF_FILE).write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    except OSError:
        pass


def touch(root, name):
    """Note that a project was opened now (called wherever the current project is remembered)."""
    with _lock:
        data = _load(root)
        data["opened"][name] = time.strftime("%Y-%m-%dT%H:%M:%S")
        _save(root, data)


def _project(root, name):
    name = safe_project_name(name)
    if not (Path(root) / name / "state.json").is_file():
        raise ValueError(f"Project '{name}' not found.")
    return name


def listing(root, current):
    """The projects with their last activity (opened or last step, whichever is later), archived flag and whether a
    preview exists, newest first; plus the linked Blender folders."""
    data = _load(root)
    projects = []
    for p in list_projects(root):
        opened = data["opened"].get(p["name"])
        last = max(filter(None, (opened, (p["updated"] or "").replace(" ", "T")[:19] or None)), default=None)
        thumb = bool(p["active"]) and (Path(root) / p["name"] / "versions" / p["active"] / "thumb.png").is_file()
        projects.append(dict(p, opened=opened, last=last, archived=p["name"] in data["archived"], thumb=thumb))
    projects.sort(key=lambda p: p["last"] or "", reverse=True)
    linked = [{"path": d, "name": Path(d).name or d, "missing": not Path(d).is_dir()} for d in data["linked"]]
    return {"current": current, "projects": projects, "linked": linked}


def thumb(root, name):
    """The preview of a project's current step (the agent's or person's last version), or None."""
    name = _project(root, name)
    active = json.loads((Path(root) / name / "state.json").read_text(encoding="utf-8")).get("active")
    file = Path(root) / name / "versions" / str(active) / "thumb.png"
    return file if active and file.is_file() else None


def archive(root, name, archived=True):
    name = _project(root, name)
    with _lock:
        data = _load(root)
        data["archived"] = [n for n in data["archived"] if n != name] + ([name] if archived else [])
        _save(root, data)
    return {"project": name, "archived": bool(archived)}


def delete(root, name, current):
    """Remove a Chisel project (its folder with versions and working copy). Never the open one."""
    name = _project(root, name)
    if name == current:
        raise ValueError("The open project cannot be deleted. Open another one first.")
    shutil.rmtree(Path(root) / name)
    with _lock:
        data = _load(root)
        data["opened"].pop(name, None)
        data["archived"] = [n for n in data["archived"] if n != name]
        _save(root, data)
    return {"project": name, "deleted": True}


def link(root, folder):
    path = Path(str(folder or "")).expanduser()
    if not path.is_dir():
        raise ValueError(f"Not a folder: {path}")
    path = str(path.resolve())
    with _lock:
        data = _load(root)
        if path not in data["linked"]:
            data["linked"].append(path)
        _save(root, data)
    return {"path": path, "name": Path(path).name or path}


def unlink(root, folder):
    """Forget a linked folder; the folder and its files stay as they are."""
    with _lock:
        data = _load(root)
        data["linked"] = [d for d in data["linked"] if d != str(folder)]
        _save(root, data)
    return {"path": str(folder), "linked": False}
