# SPDX-License-Identifier: AGPL-3.0-or-later
"""Recover a Strand from a verified chain of old brush checkpoints, without writing it."""

import json

import bpy

from .sculpting import mesh_surface_arrays, surface_key
from .strand_attachment import transport


def _archived_surface(path, current):
    source = current[0]
    present = set(bpy.data.user_map())
    try:
        with bpy.data.libraries.load(str(path), link=True) as (available, loading):
            if source.data.name not in available.meshes:
                return None
            loading.meshes = [source.data.name]
        mesh = loading.meshes[0]
        if mesh is None:
            return None
        pos, triangles = mesh_surface_arrays(mesh)
        key = surface_key(pos, triangles, source.matrix_world)
        return key, pos.reshape(-1, 3), triangles.reshape(-1, 3)
    finally:
        added = set(bpy.data.user_map()) - present
        if added:
            bpy.data.batch_remove(ids=added)


def recover(project, current, saved_graph, saved_key, cast):
    active = project.state.get("active")
    vid = active
    rows = {row["id"]: row for row in project.versions()}
    candidates = []
    saw_brush = False
    # Other strand saves can intervene without editing the base. Do not cross
    # unrelated edits or a remesh, and require the exact archived base hash.
    for _ in range(64):
        row = rows.get(vid)
        tool = row.get("tool") if row else None
        if tool not in {"viewer_sculpt","viewer_strand"}:
            break
        if tool == "viewer_sculpt":
            saw_brush = True
        elif saw_brush:
            candidates.append(vid)
            if len(candidates) == 16:
                break
        vid = row.get("parent")
    path = project.version_file(active,"scene.blend")
    if not candidates or not path:
        return None
    latest = _archived_surface(path,current)
    if not latest or latest[0] != current[1]:
        return None
    for vid in candidates:
        path = project.version_file(vid,"scene.blend")
        initial = _archived_surface(path,current) if path else None
        if initial and initial[0] == saved_key:
            pos,triangles = initial[1:]
            scale = float(((pos.max(0)-pos.min(0))**2).sum()**0.5)/2
            return transport(json.loads(saved_graph),(current[0],saved_key,scale,pos,triangles),current,cast)
    return None
