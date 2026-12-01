# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Opening and switching project scenes."""

import shutil

import bpy

from .base import ensure_object_mode, op_ctx
from .inspect import quick_stats
from .owner import claim_scene, scene_belongs
from .references import reference_place
from .versions import checkpoint

def scene_file(project):
    """Newest of working.blend and the active version's scene: what this project last looked like."""
    candidates = []
    working = project.root / "working.blend"
    if working.is_file():
        candidates.append(working)
    active = project.state.get("active")
    blend = project.version_file(active, "scene.blend") if active else None
    if blend:
        candidates.append(blend)
    return max(candidates, key=lambda f: f.stat().st_mtime) if candidates else None


def clear_scene():
    """Empty scene without touching preferences or UI (unlike read_factory_settings)."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for coll in list(bpy.data.collections):
        bpy.data.collections.remove(coll)
    for action in list(bpy.data.actions):  # fake users keep walk cycles alive; a new creation starts without them
        bpy.data.actions.remove(action)
    try:
        bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    except (AttributeError, TypeError):
        pass


def open_project_scene(project):
    ensure_object_mode()
    source = scene_file(project)
    if source is None:
        clear_scene()
        claim_scene(project)
        return None
    working = project.root / "working.blend"
    if source != working:
        shutil.copyfile(source, working)
    with op_ctx():
        bpy.ops.wm.open_mainfile(filepath=str(working))
    claim_scene(project)
    for ref in project.references():
        if ref.get("view"):
            try:
                reference_place(project, ref)
            except Exception as error:
                print("Chisel: reference placement failed:", error)
    try:  # the person's folders and masks live in the project; the scene file can be older
        from .. import mask_objects
        mask_objects.sync(project)
    except Exception as error:
        print("Chisel: mask sync after opening failed:", error)
    return str(source)


def project_switch(old, new, create):
    """Save the old project's scene, then open or start the new one. Main thread only."""
    ensure_object_mode()
    if old is not None and scene_belongs(old):  # a startup scene or foreign file must not become old's state
        with op_ctx():
            bpy.ops.wm.save_as_mainfile(filepath=str(old.root / "working.blend"), copy=True, check_existing=False)
    if create:
        clear_scene()
        meta = checkpoint(new, "New project (empty scene)", tool="project_new", thumbnail=False, claim=True)
        return {"project": new.name, "created": True, "version": meta["id"]}
    loaded = open_project_scene(new)
    return {"project": new.name, "created": False, "loaded": loaded, "stats": quick_stats()}
