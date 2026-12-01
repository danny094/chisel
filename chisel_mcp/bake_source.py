# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""texture_bake from another object: color (and details) of the original carried onto a light mesh lying on it,
e.g. a net from mask_densify on a generated model. Cycles' "selected to active": rays go out from the light mesh
along its normals and read the original's material where they hit."""

import contextlib

import numpy as np

from .blender_ops import ToolError, get_object

NET_KEY = "chisel_from_mask"
SOURCE_KEY = "chisel_retopo_source"


def resolve(obj, source):
    """the object to bake from: `source`, or the original a net / retopo result was made from; None = own materials"""
    name = source or (obj.get(SOURCE_KEY) if NET_KEY in obj.keys() else None)
    if not name:
        return None
    src = get_object(name, mesh=True)
    if src is obj:
        raise ToolError("source and object must be different objects")
    if not any(src.data.materials):
        raise ToolError(f"'{src.name}' has no material to take the color from")
    return src


def reach(obj, src, extrusion=None):
    """(cage extrusion, max ray distance) in m: from how far the original lies from the light mesh"""
    if extrusion:
        ext = float(extrusion)
    else:
        from .normal_bake import _distances
        d = _distances(obj, src)
        ext = max(1.3 * float(np.percentile(d, 99.5)) if len(d) else 0.01, 0.0015)
    return ext, 2.5 * ext


RAY_FLAGS = ("visible_diffuse", "visible_glossy", "visible_transmission", "visible_volume_scatter",
             "visible_shadow")


@contextlib.contextmanager
def selected_with(obj, src, ray_hidden=False):
    """obj active, src also selected (unhidden for the bake, hidden again afterwards). ray_hidden: the light mesh is
    invisible to rays (for AO: it lies over the original and would shade it, giving dark blotches)."""
    import bpy
    was_hidden = src.hide_get()
    was_render = src.hide_render
    flags = {f: getattr(obj, f) for f in RAY_FLAGS if hasattr(obj, f)} if ray_hidden else {}
    for f in flags:
        setattr(obj, f, False)
    src.hide_set(False)
    src.hide_render = False
    for other in bpy.context.view_layer.objects:
        other.select_set(False)
    src.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    try:
        yield
    finally:
        try:
            for f, v in flags.items():
                setattr(obj, f, v)
            src.select_set(False)
            src.hide_set(was_hidden)
            src.hide_render = was_render
        except ReferenceError:
            pass


def roughness_of(materials):
    out = []
    for mat in materials:
        if mat and mat.node_tree:
            bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if bsdf:
                out.append(bsdf.inputs["Roughness"].default_value)
    return out
