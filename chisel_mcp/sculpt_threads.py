# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Threads in Sculpt mode: a simple parent system to connect and pose parts. A thread runs between two points; a
point sits on a part (it moves with it) or free in space (a joint). Every point has a strength 0..1: how much its part
goes along when the other end is moved. Threads that hang together form a group with one colour; its first thread is
the main thread. Kept per project in sculpt_threads.json (Blender world coordinates), not in Blender itself; posing
writes the parts' new placement into Blender as one step by the person.

{"nodes": [{"id": "n1", "part": "Blob" | null, "p": [x, y, z], "w": 1.0}],
 "threads": [{"id": "t1", "a": "n1", "b": "n2", "group": "g1"}],
 "main": {"g1": "t1"}}"""

import json
import os

FILE = "sculpt_threads.json"
EMPTY = {"nodes": [], "threads": [], "main": {}}


def _path(project):
    return project.root / FILE


def load(project, *, strict=False):
    try:
        data = json.loads(_path(project).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return dict(EMPTY)
    except (OSError, ValueError):
        if strict:
            raise
        return dict(EMPTY)
    return {k: data.get(k, EMPTY[k]) for k in EMPTY}


def save(project, data):
    """Check the shape, then write atomically. Returns what was stored."""
    if not isinstance(data, dict):
        raise ValueError("threads must be an object")
    nodes, threads, main = data.get("nodes") or [], data.get("threads") or [], data.get("main") or {}
    ids = set()
    clean_nodes = []
    for n in nodes:
        p = n.get("p")
        if not isinstance(p, (list, tuple)) or len(p) != 3:
            raise ValueError(f"node {n.get('id')}: p must be [x, y, z]")
        ids.add(str(n["id"]))
        clean_nodes.append({"id": str(n["id"]), "part": n.get("part") or None, "p": [float(v) for v in p],
                            "w": min(max(float(n.get("w", 1.0)), 0.0), 1.0)})
    clean_threads = [{"id": str(t["id"]), "a": str(t["a"]), "b": str(t["b"]), "group": str(t.get("group") or "g1")}
                     for t in threads if str(t.get("a")) in ids and str(t.get("b")) in ids]
    out = {"nodes": clean_nodes, "threads": clean_threads, "main": {str(k): str(v) for k, v in main.items()}}
    path = _path(project)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(out, indent=1), encoding="utf-8")
    os.replace(tmp, path)
    return out


def rename_parts(project, mapping):
    """Parts merged into another: their points now sit on that one (sculpt_parts.merge)."""
    data = load(project)
    changed = False
    for n in data["nodes"]:
        if n.get("part") in mapping:
            n["part"] = mapping[n["part"]]
            changed = True
    if changed:
        save(project, data)


def remove_parts(project, names):
    """Parts were deleted: their points go, and with them the threads that hung on those points."""
    data = load(project)
    gone = {n["id"] for n in data["nodes"] if n.get("part") in set(names)}
    if not gone:
        return
    data["nodes"] = [n for n in data["nodes"] if n["id"] not in gone]
    data["threads"] = [t for t in data["threads"] if t["a"] not in gone and t["b"] not in gone]
    used = {t["a"] for t in data["threads"]} | {t["b"] for t in data["threads"]}
    data["nodes"] = [n for n in data["nodes"] if n["id"] in used]  # free joints left without a thread
    groups = {t["group"] for t in data["threads"]}
    data["main"] = {g: t for g, t in data["main"].items() if g in groups and any(x["id"] == t for x in data["threads"])}
    save(project, data)


def delete_parts(project, names):
    """Blender side: delete parts from Sculpt mode (one step by the person), then tidy the threads."""
    from .blender_ops import user_delete
    result = user_delete(project, names)
    remove_parts(project, result["deleted"])
    return result


def pose(project, deltas, threads=None):
    """Blender side: move parts by the viewer's world-space deltas (4x4, row major), save one step by the person."""
    import bpy
    from mathutils import Matrix

    from .ops.base import ToolError, ensure_object_mode
    from .ops.versions import checkpoint
    ensure_object_mode()
    if not deltas:
        raise ToolError("Nothing was posed")
    moved = []
    for name, d in deltas.items():
        obj = bpy.data.objects.get(str(name))
        if obj is None:
            raise ToolError(f"No object '{name}' in Blender (reload the viewer)")
        if len(d) != 16:
            raise ToolError(f"Delta for '{name}' must have 16 numbers")
        m = Matrix([d[0:4], d[4:8], d[8:12], d[12:16]])
        obj.matrix_world = m @ obj.matrix_world
        moved.append(obj.name)
    if threads is not None:
        save(project, threads)
    label = "Posed by you: " + ", ".join(moved)
    meta = checkpoint(project, label[:120], author="user", tool="viewer_sculpt")
    return {"moved": moved, "version": meta["id"]}
