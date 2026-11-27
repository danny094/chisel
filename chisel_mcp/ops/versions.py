# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Checkpoints and version_restore."""

import shutil
import time

import bpy

from .base import ToolError, ensure_object_mode, mesh_objects, op_ctx
from .inspect import quick_stats
from .render import render_views
from .references import reference_place

MILESTONE_TOOLS = {None, "build", "asset_generate", "version_checkpoint", "project_new", "file_import",
                   "rig_biped", "animate_walk"}


def checkpoint(project, label, author="agent", tool=None, thumbnail=True, milestone=None):
    ensure_object_mode()
    vid, folder = project.reserve_version()
    from .. import mask_objects
    with op_ctx():
        bpy.ops.wm.save_as_mainfile(filepath=str(folder / "scene.blend"), copy=True, check_existing=False)
    with op_ctx(), mask_objects.hidden_masks():  # the viewer draws the person's masks itself
        bpy.ops.export_scene.gltf(filepath=str(folder / "model.glb"), export_format="GLB",
                                  use_selection=False, use_visible=True, export_apply=True, export_yup=True,
                                  export_animations=True)  # hidden objects (e.g. a bake source) stay out of the viewer
    if thumbnail and mesh_objects():
        try:
            render_views(["three_quarter"], 360, 225, folder / "thumb.png", style="studio")
        except Exception as error:  # a missing thumbnail must not fail the step
            print("Chisel: thumbnail failed:", error)
    meta = {
        "id": vid,
        "label": (label or "Checkpoint")[:120],
        "author": author,
        "tool": tool,
        "created": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "stats": quick_stats(),
        "kind": "milestone" if (milestone if milestone is not None
                                else (author == "user" or tool in MILESTONE_TOOLS)) else "step",
    }
    project.add_version(meta)
    return meta


def version_restore(project, vid):
    source = project.version_file(vid, "scene.blend")
    if source is None:
        raise ToolError(f"Version '{vid}' not found")
    working = project.root / "working.blend"
    shutil.copyfile(source, working)
    with op_ctx():
        bpy.ops.wm.open_mainfile(filepath=str(working))
    for ref in project.references():  # references added after that version still belong in the scene
        if ref.get("view"):
            try:
                reference_place(project, ref)
            except Exception as error:
                print("Chisel: reference placement after restore failed:", error)
    try:  # folders and masks live in the project, not in a version: put them back as they are now
        from .. import mask_objects
        mask_objects.sync(project)
    except Exception as error:
        print("Chisel: mask sync after restore failed:", error)
    project.set_active(vid)
    return {"restored": vid, "stats": quick_stats()}
