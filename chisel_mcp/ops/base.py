# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Shared basics for all ops: ToolError, scene access, object lookup, mesh arrays, operator context."""

import contextlib

import bpy
import numpy as np
from mathutils import Matrix, Vector

class ToolError(Exception):
    """A user-facing error the agent can act on."""


def op_ctx():
    """Context override so operators also work from timers in the GUI."""
    wm = bpy.context.window_manager
    window = bpy.context.window or (wm.windows[0] if wm and len(wm.windows) else None)
    if window is None:
        return contextlib.nullcontext()
    kwargs = {"window": window, "screen": window.screen}
    area = next((a for a in window.screen.areas if a.type == "VIEW_3D"), None)
    if area:
        kwargs["area"] = area
        region = next((r for r in area.regions if r.type == "WINDOW"), None)
        if region:
            kwargs["region"] = region
    return bpy.context.temp_override(**kwargs)


def ensure_object_mode():
    obj = bpy.context.view_layer.objects.active if bpy.context.view_layer else None
    if obj is not None and obj.mode != "OBJECT":
        with op_ctx():
            bpy.ops.object.mode_set(mode="OBJECT")


def r3(values, digits=4):
    return [round(float(v), digits) for v in values]


def scene():
    return bpy.context.scene


def mesh_objects(names=None):
    objs = [o for o in scene().objects if o.type == "MESH" and o.visible_get() and "chisel_mask" not in o.keys()]
    if names:
        wanted = set(names)
        objs = [o for o in objs if o.name in wanted]
    return objs


def get_object(name, mesh=False):
    obj = bpy.data.objects.get(name or "")
    if obj is None or obj.name not in scene().objects:
        names = ", ".join(o.name for o in scene().objects) or "none"
        raise ToolError(f"Object '{name}' not found. Objects in scene: {names}")
    if mesh and obj.type != "MESH":
        raise ToolError(f"Object '{name}' is a {obj.type}, not a mesh")
    return obj


def world_bbox(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    if not pts:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi


def tri_count(me):
    if not len(me.polygons):
        return 0
    totals = np.empty(len(me.polygons), dtype=np.int32)
    me.polygons.foreach_get("loop_total", totals)
    return int((totals - 2).sum())


def mesh_arrays(me):
    n = len(me.vertices)
    co = np.empty(n * 3, dtype=np.float64)
    me.vertices.foreach_get("co", co)
    edges = np.empty(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get("vertices", edges)
    return co.reshape(-1, 3), edges.reshape(-1, 2)


def apply_scale(obj):
    """Bake the object's scale into the mesh so modifiers work in true units."""
    if obj.type != "MESH" or all(abs(s - 1.0) < 1e-6 for s in obj.scale):
        return
    obj.data.transform(Matrix.Diagonal(Vector(obj.scale)).to_4x4())
    obj.scale = (1.0, 1.0, 1.0)
    obj.data.update()


def apply_all_modifiers(obj):
    """Bake the evaluated mesh (all modifiers) into the object's data."""
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    evaluated = obj.evaluated_get(dg)
    new = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=dg)
    old = obj.data
    obj.modifiers.clear()
    obj.data = new
    new.name = old.name
    if old.users == 0:
        bpy.data.meshes.remove(old)
