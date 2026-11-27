# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Chisel MCP: local MCP server and live viewer for AI agents working in Blender."""

import webbrowser
from pathlib import Path

import bpy
from bpy.app.translations import pgettext_iface as iface_

from . import dispatch
from .project import default_root

_app = None


def _prefs():
    return bpy.context.preferences.addons[__package__].preferences


def _pump():
    dispatch.pump()
    return 0.05


def start(context=None):
    global _app
    if _app is not None:
        return _app
    from .server import App

    prefs = _prefs()
    app = App(
        project_root=bpy.path.abspath(prefs.project_dir) if prefs.project_dir else None,
        port=prefs.port,
        token=prefs.token or None,
        allow_python=prefs.allow_python,
        mode="gui",
        backends_dir=bpy.path.abspath(prefs.backends_dir) if prefs.backends_dir else None,
        region=prefs.region,
        api_keys={"meshy": prefs.meshy_key, "tripo": prefs.tripo_key},
    )
    app.start()
    _app = app
    if not bpy.app.timers.is_registered(_pump):
        bpy.app.timers.register(_pump, persistent=True)
    if not bpy.app.background:
        bpy.app.timers.register(_resume_scene, first_interval=1.0)
    print(f"Chisel MCP: {app.url}/mcp  viewer: {app.viewer_url()}")
    return app


def _resume_scene():
    """After a Blender restart, show the open project's last state instead of the startup cube.
    Only when Blender sits on an untouched, unsaved startup scene: a file the user opened stays."""
    if _app is None or bpy.data.filepath or bpy.data.is_dirty:
        return None
    try:
        from . import blender_ops

        if blender_ops.scene_file(_app.project) is not None:
            blender_ops.open_project_scene(_app.project)
            _app.events.publish("project", {"name": _app.project.name})
            print(f"Chisel: Projekt '{_app.project.name}' geladen")
    except Exception as error:  # never break Blender's start
        print("Chisel: Projekt konnte nicht geladen werden:", error)
    return None


def stop():
    global _app
    if _app is not None:
        _app.stop()
        _app = None


class ChiselPreferences(bpy.types.AddonPreferences):
    bl_idname = __package__

    port: bpy.props.IntProperty(name="Port", default=8765, min=1024, max=65535)
    project_dir: bpy.props.StringProperty(
        name="Project folder", subtype="DIR_PATH", default=str(default_root()),
        description="Checkpoints, renders and exports",
    )
    token: bpy.props.StringProperty(
        name="Token", subtype="PASSWORD", default="",
        description="Optional: bearer token for MCP and the viewer",
    )
    allow_python: bpy.props.BoolProperty(
        name="Allow blender_python", default=False,
        description="Gives agents a tool that runs any Python code in Blender",
    )
    autostart: bpy.props.BoolProperty(name="Start with Blender", default=False)
    backends_dir: bpy.props.StringProperty(
        name="Generator folder", subtype="DIR_PATH", default="",
        description="Folder with local 3D generators (one backend.json per subfolder). Empty = Chisel\\backends",
    )
    region: bpy.props.StringProperty(
        name="Region", default="EU",
        description="For the license check: generators whose license excludes this region are hidden",
    )
    meshy_key: bpy.props.StringProperty(name="Meshy API key", subtype="PASSWORD", default="")
    tripo_key: bpy.props.StringProperty(name="Tripo API key", subtype="PASSWORD", default="")

    def draw(self, context):
        col = self.layout.column()
        col.prop(self, "port")
        col.prop(self, "project_dir")
        col.prop(self, "token")
        col.prop(self, "allow_python")
        col.prop(self, "autostart")
        box = col.box()
        box.label(text="3D generators")
        box.prop(self, "backends_dir")
        box.prop(self, "region")
        box.prop(self, "meshy_key")
        box.prop(self, "tripo_key")
        col.label(text="Changes apply after stopping and starting the server.")


class CHISEL_OT_start(bpy.types.Operator):
    bl_idname = "chisel.start"
    bl_label = "Start server"

    def execute(self, context):
        try:
            start(context)
        except OSError as error:
            if getattr(error, "winerror", None) == 10048 or getattr(error, "errno", None) in (48, 98):
                self.report({"ERROR"}, iface_("Port {} is in use. Is another Chisel server running (e.g. run_headless.py)? "
                                              "Stop it or choose another port.").format(_prefs().port))
            else:
                self.report({"ERROR"}, iface_("Start failed: {}").format(error))
            return {"CANCELLED"}
        return {"FINISHED"}


class CHISEL_OT_stop(bpy.types.Operator):
    bl_idname = "chisel.stop"
    bl_label = "Stop server"

    def execute(self, context):
        stop()
        return {"FINISHED"}


class CHISEL_OT_viewer(bpy.types.Operator):
    bl_idname = "chisel.open_viewer"
    bl_label = "Open viewer"

    def execute(self, context):
        if _app:
            webbrowser.open(_app.viewer_url())
        return {"FINISHED"}


class CHISEL_OT_lock(bpy.types.Operator):
    bl_idname = "chisel.toggle_lock"
    bl_label = "Edit yourself"
    bl_description = "Locks the agent's writing tools until you are done. Then a version is saved"

    def execute(self, context):
        if not _app:
            return {"CANCELLED"}
        project = _app.project
        if project.user_lock:
            project.set_user_lock(False)
            from . import blender_ops
            blender_ops.checkpoint(project, "Edited by you", author="user")
        else:
            project.set_user_lock(True)
        return {"FINISHED"}


class CHISEL_OT_checkpoint(bpy.types.Operator):
    bl_idname = "chisel.checkpoint"
    bl_label = "Save version"

    def execute(self, context):
        if _app:
            from . import blender_ops
            blender_ops.checkpoint(_app.project, "Saved by hand", author="user")
        return {"FINISHED"}


class CHISEL_PT_panel(bpy.types.Panel):
    bl_label = "Chisel MCP"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Chisel"

    def draw(self, context):
        layout = self.layout
        if _app is None:
            layout.label(text="Server stopped", icon="RADIOBUT_OFF")
            layout.operator("chisel.start", icon="PLAY")
            return
        layout.label(text=iface_("Running on port {}").format(_app.port), icon="RADIOBUT_ON", translate=False)
        layout.label(text=iface_("Project: {}").format(_app.project.name), icon="FILE_FOLDER", translate=False)
        layout.label(text=iface_("{} versions").format(len(_app.project.versions())), translate=False)
        layout.operator("chisel.open_viewer", icon="WORLD")
        locked = _app.project.user_lock is not None
        layout.operator("chisel.toggle_lock", icon="UNLOCKED" if locked else "LOCKED",
                        text="Done, hand back to the agent" if locked else "Edit yourself (pause the agent)",
                        depress=locked)
        layout.operator("chisel.checkpoint", icon="FILE_TICK")
        layout.operator("chisel.stop", icon="PAUSE")


# Blender shows these in German when its interface language is German (Preferences -> Interface -> Translation).
_DE = {
    "Project folder": "Projektordner", "Checkpoints, renders and exports": "Checkpoints, Renders und Exporte",
    "Optional: bearer token for MCP and the viewer": "Optional: Bearer-Token für MCP und Viewer",
    "Allow blender_python": "blender_python erlauben",
    "Gives agents a tool that runs any Python code in Blender": "Gibt Agenten ein Tool, das beliebigen Python-Code in Blender ausführt",
    "Start with Blender": "Beim Start von Blender starten", "Generator folder": "Generator-Ordner",
    "Folder with local 3D generators (one backend.json per subfolder). Empty = Chisel\\backends":
        "Ordner mit lokalen 3D-Generatoren (je Unterordner eine backend.json). Leer = Chisel\\backends",
    "For the license check: generators whose license excludes this region are hidden":
        "Für Lizenzprüfung: Generatoren, deren Lizenz diese Region ausschließt, werden ausgeblendet",
    "Meshy API key": "Meshy API-Key", "Tripo API key": "Tripo API-Key", "3D generators": "3D-Generatoren",
    "Changes apply after stopping and starting the server.": "Änderungen gelten nach Stop/Start des Servers.",
    "Start server": "Server starten", "Stop server": "Server stoppen", "Open viewer": "Viewer öffnen",
    "Edit yourself": "Selbst bearbeiten", "Save version": "Version speichern",
    "Locks the agent's writing tools until you are done. Then a version is saved":
        "Sperrt schreibende Agent-Tools, bis du fertig bist. Danach wird eine Version gespeichert",
    "Server stopped": "Server gestoppt", "Running on port {}": "Läuft auf Port {}", "Project: {}": "Projekt: {}",
    "{} versions": "{} Versionen", "Done, hand back to the agent": "Fertig, an Agent zurückgeben",
    "Edit yourself (pause the agent)": "Selbst bearbeiten (Agent pausieren)",
    "Port {} is in use. Is another Chisel server running (e.g. run_headless.py)? Stop it or choose another port.":
        "Port {} ist belegt. Läuft schon ein anderer Chisel-Server (z. B. run_headless.py)? Beenden oder anderen Port wählen.",
    "Start failed: {}": "Start fehlgeschlagen: {}",
}
TRANSLATIONS = {"de_DE": {(ctx, k): v for k, v in _DE.items() for ctx in ("*", "Operator")}}

CLASSES = (ChiselPreferences, CHISEL_OT_start, CHISEL_OT_stop, CHISEL_OT_viewer, CHISEL_OT_lock,
           CHISEL_OT_checkpoint, CHISEL_PT_panel)


def _autostart():
    try:
        if _prefs().autostart:
            start()
    except Exception as error:
        print("Chisel MCP autostart failed:", error)
    return None


def register():
    bpy.app.translations.register(__package__, TRANSLATIONS)
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.app.timers.register(_autostart, first_interval=1.0)


def unregister():
    stop()
    if bpy.app.timers.is_registered(_pump):
        bpy.app.timers.unregister(_pump)
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
    bpy.app.translations.unregister(__package__)
