# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""The masks unwrapped (Full mode UV view), on Blender's main thread.

Every mask becomes its own piece of one temporary object (no welding between masks, so each mask is its own UV
island and the mask borders are the seams), unwrapped with Blender's own "Unwrap" (angle based) and packed into
0..1. The viewer only shows what Blender computed. The export writes that object with its UVs, one material per
mask (named after its folder path, in the mask's colour), an "ID" colour attribute for an ID map, and the UV
layout as a picture, to the project's exports folder. The temporary object is always removed again.
"""

from contextlib import contextmanager

import bpy
import bmesh

from .blender_ops import ToolError, op_ctx
from .mask_objects import _paths

TMP = "chisel_uv_tmp"
MARGIN = 0.02


def _pick(project, ids):
    masks = [m for m in project.masks() if not ids or m["id"] in ids]
    if not masks:
        raise ToolError("No masks to unwrap.")
    return masks


def _build(masks):
    """the temporary object: every mask its own piece; `where` = (mask index, face index in the mask) per polygon"""
    bm = bmesh.new()
    part = bm.faces.layers.int.new("chisel_uv_part")
    where = []
    for k, m in enumerate(masks):
        vs = [bm.verts.new(v) for v in m["verts"]]
        for j, f in enumerate(m["faces"]):
            try:
                bf = bm.faces.new([vs[i] for i in f])
            except ValueError:  # the same face twice: Blender would not keep it either
                continue
            bf[part] = k
            where.append((k, j))
    me = bpy.data.meshes.new(TMP)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(TMP, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj, where


@contextmanager
def _temporary_mesh(masks):
    with op_ctx():
        if bpy.context.mode != "OBJECT":
            raise ToolError("Switch Blender to Object Mode to preview or export UVs.")
        layer = bpy.context.view_layer
        active = layer.objects.active
        selected = [obj for obj in layer.objects if obj.select_get()]
        temp, where = _build(masks)
        try:
            yield temp, where
        finally:
            if layer.objects.active == temp and temp.mode != "OBJECT":
                bpy.ops.object.mode_set(mode="OBJECT")
            _drop(temp)
            for obj in layer.objects:
                obj.select_set(obj in selected)
            layer.objects.active = active


def _unwrap(obj):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    obj.data.uv_layers.new(name="UVMap")
    with op_ctx():
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=MARGIN)
        bpy.ops.uv.pack_islands(margin=MARGIN)
        bpy.ops.object.mode_set(mode="OBJECT")


def _drop(obj):
    me = obj.data
    bpy.data.objects.remove(obj, do_unlink=True)
    if me.users == 0:
        bpy.data.meshes.remove(me)


def layout(project, ids=None):
    """{masks: [{id, name, path, color, faces: [[[u, v] per corner] or None per mask face]}]}"""
    masks = _pick(project, ids)
    paths = _paths(project.folders())
    with _temporary_mesh(masks) as (obj, where):
        _unwrap(obj)
        me = obj.data
        uv = me.uv_layers.active.data
        out = [{"id": m["id"], "name": m["name"], "path": "/".join(p for p in (paths.get(m["folder"], ""), m["name"]) if p),
                "color": m.get("color", "#888888"), "faces": [None] * len(m["faces"])} for m in masks]
        for poly, (k, j) in zip(me.polygons, where):
            out[k]["faces"][j] = [[round(uv[li].uv[0], 6), round(uv[li].uv[1], 6)] for li in poly.loop_indices]
        return {"masks": out}


def _hex_rgb(color):
    c = (color or "#888888").lstrip("#")
    return tuple(int(c[i:i + 2], 16) / 255 for i in (0, 2, 4))


def export(project, ids=None, fmt="glb", stem="masks_uv"):
    """the unwrapped masks as a file (glb / obj / fbx) plus the UV layout picture, in the exports folder"""
    fmt = str(fmt).lower()
    if fmt not in ("glb", "obj", "fbx"):
        raise ToolError("format must be glb, obj or fbx")
    masks = _pick(project, ids)
    paths = _paths(project.folders())
    made = []
    mats = []
    try:
        with _temporary_mesh(masks) as (obj, where):
            _unwrap(obj)
            me = obj.data
            for m in masks:  # one material per mask, named after its folder path, in its colour
                name = "/".join(p for p in (paths.get(m["folder"], ""), m["name"]) if p)
                mat = bpy.data.materials.new(name)
                mats.append(mat)
                rgb = _hex_rgb(m.get("color"))
                mat.diffuse_color = (*rgb, 1.0)
                mat.use_nodes = True
                bsdf = mat.node_tree.nodes.get("Principled BSDF")
                if bsdf is not None:
                    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
                me.materials.append(mat)
            ids_attr = me.color_attributes.new("ID", "BYTE_COLOR", "CORNER")  # an ID map for texturing tools
            for poly, (k, _j) in zip(me.polygons, where):
                poly.material_index = k
                rgb = _hex_rgb(masks[k].get("color"))
                for li in poly.loop_indices:
                    ids_attr.data[li].color = (*rgb, 1.0)
            obj.name = stem
            folder = project.exports_dir
            folder.mkdir(parents=True, exist_ok=True)
            target = folder / f"{stem}.{fmt}"
            for o in bpy.context.view_layer.objects:
                o.select_set(o is obj)
            bpy.context.view_layer.objects.active = obj
            with op_ctx():
                if fmt == "glb":
                    bpy.ops.export_scene.gltf(filepath=str(target), export_format="GLB", use_selection=True)
                elif fmt == "obj":
                    bpy.ops.wm.obj_export(filepath=str(target), export_selected_objects=True, export_uv=True,
                                          export_materials=True, export_colors=True)
                else:
                    bpy.ops.export_scene.fbx(filepath=str(target), use_selection=True)
            made.append(target.name)
            if fmt == "obj" and (folder / f"{stem}.mtl").is_file():
                made.append(f"{stem}.mtl")  # the colours of the materials
            made += _layout_picture(obj, folder / f"{stem}_layout")
            return {"files": sorted(set(made)), "folder": str(folder)}
    finally:
        for mat in mats:
            if mat.users == 0:
                bpy.data.materials.remove(mat)


def _layout_picture(obj, base):
    """Blender's own "Export UV Layout": a PNG where the GPU is there (Blender with its window), else an SVG"""
    with op_ctx():
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        try:
            if bpy.app.background:
                bpy.ops.uv.export_layout(filepath=str(base) + ".svg", mode="SVG", size=(2048, 2048), opacity=0.4,
                                         export_all=True)
                return [base.name + ".svg"]
            bpy.ops.uv.export_layout(filepath=str(base) + ".png", mode="PNG", size=(2048, 2048), opacity=0.4,
                                     export_all=True)
            name = base.name + ".png"
        except Exception:
            bpy.ops.uv.export_layout(filepath=str(base) + ".svg", mode="SVG", size=(2048, 2048), opacity=0.4,
                                     export_all=True)
            name = base.name + ".svg"
        finally:
            bpy.ops.object.mode_set(mode="OBJECT")
    return [name]
