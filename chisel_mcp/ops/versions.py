# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Checkpoints and version_restore."""

import shutil
import time

import bpy

from .glb_copy import export_glb, preserve_context
from .base import ToolError, ensure_object_mode, mesh_objects, op_ctx
from .inspect import quick_stats
from .owner import claim_scene, require_scene
from .render import render_views
from .references import reference_place

MILESTONE_TOOLS = {None, "build", "asset_generate", "version_checkpoint", "project_new", "file_import",
                   "rig_biped", "animate_walk"}


def _export_preview(path):
    export_glb(path, preview=True)


@preserve_context()
def checkpoint(project, label, author="agent", tool=None, thumbnail=True, milestone=None, claim=False):
    """claim=True: the scene in Blender becomes this project's even if it came from elsewhere (a new
    project, or the person chose 'Use this scene'). Otherwise a foreign scene is refused, never saved."""
    ensure_object_mode()
    if not claim:
        require_scene(project)
    claim_scene(project)  # before saving, so the step's file carries the mark
    vid, folder = project.reserve_version()
    from .. import mask_objects
    with op_ctx():
        saved = bpy.ops.wm.save_as_mainfile(filepath=str(folder / "scene.blend"), copy=True, check_existing=False)
        if "FINISHED" not in saved:
            raise ToolError("Blender did not save the checkpoint")
        # History renders the actual checkpoint. Full mode draws live masks
        # separately, so its reference surface must never include those cages.
        masks = [o.name for o in bpy.context.scene.objects if mask_objects.is_mask(o) and o.visible_get()]
        _export_preview(folder / "model.glb")
        if masks:
            with mask_objects.hidden_masks():
                _export_preview(folder / "edit.glb")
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
    if masks:
        meta["preview_masks"] = masks
    # which objects this step holds and which it added: the viewer puts eye and delete on rows that added some
    names = sorted(o.name for o in mesh_objects())
    if len(names) <= 500:  # a scatter of thousands of stones would bloat state.json: then no list
        meta["objects"] = names
    parent = project.version(project.state.get("active")) if project.state.get("active") else None
    if "objects" not in meta:
        pass
    elif parent is None:
        meta["added"] = names
    elif "objects" in parent:
        meta["added"] = sorted(set(names) - set(parent["objects"]))
    project.add_version(meta)
    try:
        from .fingerprint import scene_fingerprint
        project.saved_fp = scene_fingerprint()
    except Exception as error:  # only an optimisation for leaving Full Mode
        print("Chisel: fingerprint failed:", error)
    return meta


def user_delete(project, names):
    """The person deleted objects in the viewer's object list: remove each with everything parented to it
    (a rig with its mesh), then save a step by the person, so loading the step before brings them back."""
    from .. import mask_objects
    ensure_object_mode()
    names = [str(n) for n in names or [] if n]
    if not names:
        raise ToolError("No object given")
    doomed = []
    for name in names:
        obj = bpy.data.objects.get(name)
        if obj is None:
            raise ToolError(f"No object '{name}' in the scene (it may be gone already, reload the viewer)")
        if mask_objects.is_mask(obj):
            raise ToolError(f"'{name}' is a mask: delete it in Full mode under Layers")
        from ..sculpt_strand import _outputs
        for o in [obj, *obj.children_recursive]:
            if o.type=='MESH' and _outputs(o.name):
                raise ToolError("Resolve attached strands before deleting this object.")
            if o not in doomed:
                doomed.append(o)
    gone = [o.name for o in doomed]
    for o in reversed(doomed):  # children first
        data = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if isinstance(data, bpy.types.Mesh) and data.users == 0:
            bpy.data.meshes.remove(data)
    project.forget_hidden(gone)
    label = "Deleted by you: " + ", ".join(names)
    meta = checkpoint(project, label[:120], author="user", tool="viewer_delete")
    return {"deleted": gone, "version": meta["id"]}


def version_restore(project, vid):
    source = project.version_file(vid, "scene.blend")
    if source is None:
        raise ToolError(f"Version '{vid}' not found")
    working = project.root / "working.blend"
    shutil.copyfile(source, working)
    with op_ctx():
        bpy.ops.wm.open_mainfile(filepath=str(working))
    claim_scene(project)
    from .. import sculpt_masks
    sculpt_masks.restore_ids(project, vid)
    from .. import sculpt_handoff
    from .. import sculpt_lifecycle
    sculpt_lifecycle.restore(project,vid)
    sculpt_handoff.restore(project,vid)
    for ref in project.references():  # references added after that version still belong in the scene
        if ref.get("view"):
            try:
                reference_place(project, ref)
            except Exception as error:
                print("Chisel: reference placement after restore failed:", error)
    try:  # folders and masks live in the project, not in a version: put them back as they are now
        from .. import mask_objects
        mask_objects.sync(project)
        sculpt_masks.restore_ids(project, vid)
    except Exception as error:
        print("Chisel: mask sync after restore failed:", error)
    project.set_active(vid)
    return {"restored": vid, "stats": quick_stats()}
