# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""The project's scene in the Blender window: autosave, and bringing the project back when Chisel starts.

Autosave: every two minutes, if something changed, the scene is saved into the project's working.blend (not
as a version). After a crash or a quit without saving, the next start opens that state.

Start: Chisel always shows its project. An untouched startup scene or a saved file is closed without asking;
a scene with unsaved changes asks first whether to save it (to its own file, or into the projects folder
under _gesichert/ when it never had one)."""

import importlib
import time
from pathlib import Path

import bpy
from bpy.app.handlers import persistent

AUTOSAVE_SECONDS = 120
_changed = False


def _app():
    return importlib.import_module(__package__)._app


@persistent
def _on_change(_scene, _depsgraph):
    global _changed
    _changed = True


def autosave():
    """Timer: save the project's scene when it changed. Never a foreign scene, never in the middle of
    sculpting or editing (the mesh is only complete in Object Mode)."""
    global _changed
    app = _app()
    if app is None:
        return None
    try:
        from . import blender_ops
        if _changed and bpy.context.mode == "OBJECT" and blender_ops.scene_belongs(app.project):
            with blender_ops.op_ctx():
                bpy.ops.wm.save_as_mainfile(filepath=str(app.project.root / "working.blend"), copy=True,
                                            check_existing=False)
            _changed = False
    except Exception as error:  # an autosave must never break Blender
        print("Chisel: autosave failed:", error)
    return AUTOSAVE_SECONDS


def register():
    if _on_change not in bpy.app.handlers.depsgraph_update_post:
        bpy.app.handlers.depsgraph_update_post.append(_on_change)
    if not bpy.app.timers.is_registered(autosave):
        bpy.app.timers.register(autosave, first_interval=AUTOSAVE_SECONDS, persistent=True)


def unregister():
    if _on_change in bpy.app.handlers.depsgraph_update_post:
        bpy.app.handlers.depsgraph_update_post.remove(_on_change)
    if bpy.app.timers.is_registered(autosave):
        bpy.app.timers.unregister(autosave)


def _open(app):
    global _changed
    from . import blender_ops
    blender_ops.open_project_scene(app.project)
    _changed = False
    app.events.publish("project", {"name": app.project.name})
    print(f"Chisel: Projekt '{app.project.name}' geladen")


def resume():
    """Timer after the server started: bring the project into Blender, asking only when that would lose
    unsaved work."""
    app = _app()
    if app is None or bpy.app.background:
        return None
    try:
        from . import blender_ops
        if blender_ops.scene_belongs(app.project):
            return None
        if not bpy.data.is_dirty:
            _open(app)
            return None
        window = bpy.context.window_manager.windows[0]
        with bpy.context.temp_override(window=window, screen=window.screen):
            bpy.ops.chisel.load_project("INVOKE_DEFAULT")
    except Exception as error:  # never break Blender's start
        print("Chisel: Projekt konnte nicht geladen werden:", error)
    return None


def _rescue_path(app):
    folder = Path(app.project.root).parent / "_gesichert"
    folder.mkdir(parents=True, exist_ok=True)
    return folder / time.strftime("Szene %Y-%m-%d %H-%M-%S.blend")


class CHISEL_OT_load_project(bpy.types.Operator):
    bl_idname = "chisel.load_project"
    bl_label = "Load project"
    bl_description = "Closes the scene in Blender and opens the project's last state"

    keep: bpy.props.EnumProperty(
        name="Current scene",
        items=[("SAVE", "Save it first", "Keeps the current scene as a .blend file"),
               ("DISCARD", "Don't save", "Its unsaved changes are lost")],
        default="SAVE",
    )

    def invoke(self, context, event):
        if not _app():
            return {"CANCELLED"}
        if bpy.data.is_dirty:
            return context.window_manager.invoke_props_dialog(self, width=420, title=self.bl_label,
                                                              confirm_text="Load project")
        return self.execute(context)

    def draw(self, context):
        layout = self.layout
        app = _app()
        layout.label(text=bpy.app.translations.pgettext_iface("Chisel opens the project '{}'.").format(
            app.project.name if app else ""), translate=False)
        layout.label(text="The scene in Blender has unsaved changes. Save it?")
        layout.prop(self, "keep", expand=True)

    def execute(self, context):
        app = _app()
        if not app:
            return {"CANCELLED"}
        if self.keep == "SAVE" and bpy.data.is_dirty:
            from . import blender_ops
            if bpy.data.filepath:
                with blender_ops.op_ctx():
                    bpy.ops.wm.save_mainfile()
                target = bpy.data.filepath
            else:
                target = str(_rescue_path(app))
                with blender_ops.op_ctx():
                    bpy.ops.wm.save_as_mainfile(filepath=target, copy=True, check_existing=False)
            self.report({"INFO"}, bpy.app.translations.pgettext_iface("Saved: {}").format(target))
        _open(app)
        return {"FINISHED"}


CLASSES = (CHISEL_OT_load_project,)
