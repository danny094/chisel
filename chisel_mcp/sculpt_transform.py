# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Whole-part Object mode. Only the Blender transform changes, never Sculpt coordinates."""
import math

import bpy

from . import sculpt_threads, sculpting
from .ops.owner import require_scene
from .ops.versions import checkpoint


def _created_here(project, obj):
    if obj.get("chisel_sculpt_part"):
        return True
    # Pre-marker projects: follow the active lineage, never infer eligibility
    # from a mesh called Blob or a similarly named object on a sibling branch.
    versions = {v["id"]: v for v in project.versions()}
    vid = project.state.get("active")
    while vid in versions:
        step = versions.pop(vid)
        if obj.name in step.get("added", ()):
            return step.get("tool") == "viewer_sculpt" and step.get("label") in (
                f"New blob: {obj.name}", f"Ball added by you: {obj.name}")
        vid = step.get("parent")
    return False


def _standalone(project, obj):
    if (not _created_here(project, obj) or not obj.visible_get() or obj.mode != "OBJECT"
            or obj.parent or obj.children or obj.constraints or obj.modifiers
            or obj.animation_data or obj.rigid_body or obj.library or obj.data.library
            or obj.data.users != 1 or obj.instance_type != "NONE"
            or tuple(obj.delta_location) != (0, 0, 0) or tuple(obj.delta_scale) != (1, 1, 1)
            or min(obj.scale) <= 0 or max(obj.scale) != min(obj.scale)):
        return False
    # A projected cage binds to the combined surface, without a per-object ID.
    if obj.name in (project.state.get("viewer_hidden") or []):
        return False
    if any(not mask.get("space") and mask.get("verts") for mask in project.masks()):
        return False
    if any(o.get("chisel_strand_source") == obj.name for o in bpy.context.scene.objects):
        return False
    threads = sculpt_threads.load(project, strict=True)
    return not any(node.get("part") == obj.name for node in threads["nodes"])


def transform(project, data, write):
    require_scene(project)
    if (not project.user_lock or data.get("scope") != project.reference_scope
            or data.get("version") != project.state.get("active") or bpy.context.mode != "OBJECT"):
        raise ValueError("stale-part")
    obj = sculpting.target(data.get("object"))
    if not _standalone(project, obj):
        raise ValueError("bound-part")

    def describe():
        return dict(object=obj.name, uid=str(obj.session_uid), scope=project.reference_scope,
                    version=project.state["active"], origin=list(obj.location), scale=obj.scale.x,
                    revision=sculpting.surface_key(*sculpting.surface_arrays(obj)))

    before = describe()
    if not write:
        return before
    if any(data.get(k) != before[k] for k in ("uid", "revision")):
        raise ValueError("stale-part")
    origin, scale = data["origin"], data["scale"]
    if (len(origin) != 3 or not all(math.isfinite(x) for x in [*origin, scale]) or scale <= 0
            or (origin != before["origin"] and scale != before["scale"])):
        raise ValueError("invalid-part-transform")
    try:
        obj.location = origin
        obj.scale = (scale,) * 3
        bpy.context.view_layer.update()
        after = describe()
        if after["revision"] == before["revision"]:
            return before
        if after["scale"] <= 0 or not all(math.isfinite(n) for n in [*after["origin"], after["scale"]]):
            raise ValueError("invalid-part-transform")
        action = "Move" if scale == before["scale"] else "Scale"
        meta = checkpoint(project, f"{action}: {obj.name}", author="user", tool="viewer_sculpt", thumbnail=False)
        return dict(after, version=meta["id"])
    except Exception:
        obj.location = before["origin"]
        obj.scale = (before["scale"],) * 3
        bpy.context.view_layer.update()
        raise
