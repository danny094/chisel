# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Which project the scene in Blender belongs to.

A checkpoint saves whatever Blender holds. After a restart Blender can sit on its startup scene (cube, light,
camera) or on a file the person opened; saving that as the project's newest step silently replaced the model.
Chisel marks the scene it loads or starts, and refuses to save a foreign one."""

import bpy

from .base import ToolError

KEY = "chisel_project"


def _scene():
    return bpy.context.scene or (bpy.data.scenes[0] if bpy.data.scenes else None)


def claim_scene(project):
    """The scene in Blender now is this project's (after opening, restoring or starting one)."""
    for scene in bpy.data.scenes:
        scene[KEY] = str(project.root)


def scene_owner():
    scene = _scene()
    return scene.get(KEY) if scene is not None else None


def scene_belongs(project):
    owner = scene_owner()
    if owner:
        return owner == str(project.root)
    # scenes saved before this mark existed: the project's own file; an unsaved scene only for a project
    # without any step yet (the startup scene must never replace a project that has a history)
    if bpy.data.filepath:
        return bpy.path.abspath(bpy.data.filepath).lower() == str(project.root / "working.blend").lower()
    return not project.versions()


def scene_mismatch(project):
    """None when Blender shows this project, else a short reason for the person."""
    if scene_belongs(project):
        return None
    owner = scene_owner()
    if owner:
        return f"Blender holds another project's scene ({owner})."
    if bpy.data.filepath:
        return f"Blender holds another file ({bpy.path.basename(bpy.data.filepath)})."
    return "Blender holds its startup scene, not the project."


def require_scene(project):
    reason = scene_mismatch(project)
    if reason:
        raise ToolError(f"{reason} Nothing was saved, so the state of project '{project.name}' is not replaced. "
                        "In Blender's Chisel panel, 'Load project' brings back its last state and "
                        "'Use this scene' makes the current scene the project's next step.")
