# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Preview renders (studio, clay, matcap, final, toon) and view directions."""

import base64
import math
import os
import shutil
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

from .base import ToolError, mesh_objects, op_ctx, scene, world_bbox

VIEW_DIRS = {
    "front": (0.0, -1.0, 0.12),
    "back": (0.0, 1.0, 0.12),
    "side": (1.0, 0.0, 0.12),
    "left": (-1.0, 0.0, 0.12),
    "top": (0.0, -0.001, 1.0),
    "three_quarter": (1.0, -1.0, 0.65),
}


class _Temp:
    """Set Blender properties temporarily and restore them in reverse order."""

    def __init__(self):
        self.undo = []

    def set(self, owner, attr, value):
        try:
            old = getattr(owner, attr)
            if hasattr(old, "__len__") and not isinstance(old, str):
                old = tuple(old)
            setattr(owner, attr, value)
        except (AttributeError, TypeError, ValueError):
            return False
        self.undo.append((owner, attr, old))
        return True

    def restore(self):
        for owner, attr, old in reversed(self.undo):
            try:
                setattr(owner, attr, old)
            except Exception:
                pass
        self.undo.clear()


PREVIEW_STYLES = ("studio", "clay", "matcap", "final", "toon", "vertex")


def _preview_setup(sc, style, temp, created, backdrop="dark"):
    """Configure render settings for a clean, comparable preview."""
    r = sc.render
    temp.set(sc.view_settings, "view_transform", "Standard")  # AgX desaturates bright colors
    temp.set(sc.view_settings, "look", "None")
    temp.set(sc.view_settings, "exposure", 0.0)
    temp.set(sc.view_settings, "gamma", 1.0)
    temp.set(r, "film_transparent", False)
    temp.set(r, "use_freestyle", False)

    world = bpy.data.worlds.new("chisel_preview_world")
    created.append(("world", world))
    light_bg = backdrop == "light"
    world.color = (0.80, 0.81, 0.83) if light_bg else (0.035, 0.037, 0.042)
    temp.set(sc, "world", world)

    if style == "vertex":  # internal: flat vertex colors, for comparing with generator input images
        temp.set(r, "engine", "BLENDER_WORKBENCH")
        temp.set(sc.display, "render_aa", "8")
        shading = sc.display.shading
        temp.set(shading, "light", "FLAT")
        temp.set(shading, "color_type", "VERTEX")
        temp.set(shading, "show_object_outline", False)
        temp.set(shading, "show_cavity", False)
        temp.set(shading, "show_shadows", False)
        world.color = (0.214, 0.214, 0.214)  # same gray as TripoSR's prepared input
        return

    if style in ("studio", "clay", "matcap"):
        temp.set(r, "engine", "BLENDER_WORKBENCH")
        temp.set(sc.display, "render_aa", "16")
        shading = sc.display.shading
        temp.set(shading, "light", "MATCAP" if style == "matcap" else "STUDIO")
        if style == "clay":
            temp.set(shading, "color_type", "SINGLE")
            temp.set(shading, "single_color", (0.80, 0.74, 0.66))
        else:
            temp.set(shading, "color_type", "MATERIAL")
        temp.set(shading, "show_object_outline", True)
        temp.set(shading, "object_outline_color", (0.02, 0.02, 0.025))
        temp.set(shading, "show_cavity", True)
        temp.set(shading, "cavity_type", "BOTH")
        temp.set(shading, "show_shadows", True)
        temp.set(shading, "shadow_intensity", 0.35)
        temp.set(shading, "show_specular_highlight", style != "clay")
        return

    if not any(temp.set(r, "engine", e) for e in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT")):
        raise ToolError("EEVEE is not available in this Blender build; use style studio")
    temp.set(sc.eevee, "taa_render_samples", 24)
    try:
        world.use_nodes = True
    except (AttributeError, TypeError):
        pass
    if world.node_tree:
        bg = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
        if bg:
            bg.inputs[0].default_value = (0.80, 0.81, 0.83, 1.0) if light_bg else (0.045, 0.047, 0.055, 1.0)
            bg.inputs[1].default_value = 0.6 if light_bg else 1.0
    for obj in sc.objects:  # consistent light rig: hide scene lights during the preview
        if obj.type == "LIGHT":
            temp.set(obj, "hide_render", True)
    for name, energy, rot in (("key", 3.5, (50, 0, 35)), ("fill", 1.2, (65, 0, -140)), ("rim", 1.5, (110, 0, 160))):
        data = bpy.data.lights.new(f"chisel_preview_{name}", "SUN")
        data.energy = energy
        data.angle = math.radians(8)
        light = bpy.data.objects.new(data.name, data)
        light.rotation_euler = [math.radians(a) for a in rot]
        sc.collection.objects.link(light)
        created.append(("light", light))
    if style == "toon":
        _add_ink_outlines(sc, created)


def _add_ink_outlines(sc, created):
    """Inverted-hull outlines: a slightly larger, flipped, black back-face shell per mesh."""
    ink = bpy.data.materials.new("chisel_preview_ink")
    created.append(("material", ink))
    ink.diffuse_color = (0.0, 0.0, 0.0, 1.0)
    ink.use_backface_culling = True
    for attr, value in (("use_backface_culling_shadow", True), ("shadow_method", "NONE")):
        try:  # the hull wraps the object and must not shade it
            setattr(ink, attr, value)
        except (AttributeError, TypeError):
            pass
    try:
        ink.use_nodes = True
    except (AttributeError, TypeError):
        pass
    if ink.node_tree:
        bsdf = next((n for n in ink.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf:
            bsdf.inputs["Base Color"].default_value = (0.0, 0.0, 0.0, 1.0)
            bsdf.inputs["Roughness"].default_value = 1.0
            if "Specular IOR Level" in bsdf.inputs:
                bsdf.inputs["Specular IOR Level"].default_value = 0.0
    objs = mesh_objects()
    lo, hi = world_bbox(objs)
    width = max((hi - lo).length * 0.006, 0.002)
    for obj in objs:
        me = obj.data
        for slot in obj.material_slots:  # the hull must not hide the real surface
            if slot.material is not None and not slot.material.use_backface_culling:
                slot.material.use_backface_culling = True
                created.append(("culling", slot.material))
        if not me.materials:
            me.materials.append(None)
            created.append(("slot", obj))
        me.materials.append(ink)
        created.append(("slot", obj))
        mod = obj.modifiers.new("chisel_preview_ink", "SOLIDIFY")
        scale = max(sum(abs(s) for s in obj.scale) / 3.0, 1e-6)
        mod.thickness = width / scale
        mod.offset = 1.0
        mod.use_flip_normals = True
        mod.use_rim = False
        mod.material_offset = len(me.materials) - 1
        created.append(("modifier", (obj, mod.name)))


def _preview_cleanup(created):
    for kind, item in reversed(created):
        try:
            if kind == "light":
                data = item.data
                bpy.data.objects.remove(item, do_unlink=True)
                bpy.data.lights.remove(data)
            elif kind == "world":
                bpy.data.worlds.remove(item)
            elif kind == "modifier":
                obj, name = item
                mod = obj.modifiers.get(name)
                if mod:
                    obj.modifiers.remove(mod)
            elif kind == "slot":
                item.data.materials.pop()
            elif kind == "culling":
                item.use_backface_culling = False
            elif kind == "material":
                bpy.data.materials.remove(item)
        except Exception as error:
            print("Chisel: preview cleanup:", error)


def render_views(views, width, height, out_path, style="studio", objects=None, backdrop="dark", extra_first=None,
                 anim_frames=None):
    sc = scene()
    objs = mesh_objects(objects)
    if not objs:
        raise ToolError("Nothing to render: no visible mesh objects")
    if style not in PREVIEW_STYLES:
        raise ToolError(f"style must be one of {', '.join(PREVIEW_STYLES)}")
    for v in views:
        if v not in VIEW_DIRS:
            raise ToolError(f"Unknown view '{v}'. Use {', '.join(VIEW_DIRS)}")
    start_frame = sc.frame_current
    lo, hi = world_bbox(objs)
    if anim_frames:  # moving parts leave the rest-pose box: frame generously
        pad = (hi - lo) * 0.15
        lo, hi = lo - pad, hi + pad
    center = (lo + hi) / 2
    radius = max((hi - lo).length / 2, 1e-3)

    r = sc.render
    temp, created = _Temp(), []
    cam_data = bpy.data.cameras.new("chisel_preview_cam")
    cam = bpy.data.objects.new("chisel_preview_cam", cam_data)
    sc.collection.objects.link(cam)
    tmp_dir = Path(out_path).parent
    frames = []
    try:
        _preview_setup(sc, style, temp, created, backdrop)
        temp.set(r, "resolution_x", width)
        temp.set(r, "resolution_y", height)
        temp.set(r, "resolution_percentage", 100)
        temp.set(r.image_settings, "file_format", "PNG")
        temp.set(r.image_settings, "color_mode", "RGB")
        temp.set(r, "filepath", r.filepath)
        temp.set(sc, "camera", cam)
        cam_data.lens = 50
        cam_data.sensor_fit = "AUTO"
        half = cam_data.angle / 2  # applies to the longer image side
        if width >= height:
            tan_x, tan_y = math.tan(half), math.tan(half) * height / width
        else:
            tan_x, tan_y = math.tan(half) * width / height, math.tan(half)
        corners = [Vector((x, y, z)) for x in (lo.x, hi.x) for y in (lo.y, hi.y) for z in (lo.z, hi.z)]
        cam_data.clip_start = max(radius * 0.01, 0.001)
        shots = [(f, v) for f in (anim_frames or [None]) for v in views]
        for i, (anim_frame, v) in enumerate(shots):
            if anim_frame is not None:
                sc.frame_set(int(anim_frame))
            direction = Vector(VIEW_DIRS[v]).normalized()
            rotation = (-direction).to_track_quat("-Z", "Y")
            right, up = rotation @ Vector((1, 0, 0)), rotation @ Vector((0, 1, 0))
            dist = 0.0
            for p in corners:
                rel = p - center
                toward = rel.dot(direction)
                dist = max(dist, toward + abs(rel.dot(right)) / tan_x, toward + abs(rel.dot(up)) / tan_y)
            dist = max(dist * 1.12, radius * 0.5)
            cam_data.clip_end = dist + radius * 4
            cam.location = center + direction * dist
            cam.rotation_euler = rotation.to_euler()
            frame = tmp_dir / f"_view_{i}.png"
            r.filepath = str(frame)
            with op_ctx():
                bpy.ops.render.render(write_still=True)
            frames.append(frame)
    finally:
        if anim_frames:
            sc.frame_set(start_frame)
        temp.restore()
        _preview_cleanup(created)
        bpy.data.objects.remove(cam, do_unlink=True)
        bpy.data.cameras.remove(cam_data)
    _stitch(([extra_first] if extra_first else []) + frames, width, height, out_path)
    for f in frames:
        if Path(f) != Path(out_path):
            try:
                os.remove(f)
            except OSError:
                pass
    return out_path


def _stitch(frames, width, height, out_path):
    """Place images side by side (heights padded to the tallest) with thin dark gaps."""
    if len(frames) == 1:
        shutil.copyfile(frames[0], out_path)
        return
    strips = []
    for f in frames:
        img = bpy.data.images.load(str(f), check_existing=False)
        w, h = img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        strips.append(px.reshape(h, w, 4))
        bpy.data.images.remove(img)
    tallest = max(s.shape[0] for s in strips)
    parts = []
    for i, strip in enumerate(strips):
        if strip.shape[0] < tallest:
            pad = np.zeros((tallest - strip.shape[0], strip.shape[1], 4), dtype=np.float32)
            pad[..., 3] = 1.0
            strip = np.concatenate([pad, strip], axis=0)
        if i:
            gap = np.zeros((tallest, 4, 4), dtype=np.float32)
            gap[..., 3] = 1.0
            parts.append(gap)
        parts.append(strip)
    combined = np.concatenate(parts, axis=1)
    h, w = combined.shape[:2]
    out = bpy.data.images.new("chisel_preview", w, h, alpha=False)
    out.pixels.foreach_set(combined.ravel())
    out.filepath_raw = str(out_path)
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)


def _scaled_reference(project, rid, height, target):
    path = project.reference_file(rid)
    if path is None:
        raise ToolError(f"Reference '{rid}' not found. Use references_list.")
    img = bpy.data.images.load(str(path), check_existing=False)
    try:
        w, h = img.size
        img.scale(max(1, round(w * height / h)), height)
        img.filepath_raw = str(target)
        img.file_format = "PNG"
        img.save()
    finally:
        bpy.data.images.remove(img)
    return target


def render_preview(project, views=("front", "side", "three_quarter"), size=384, style="studio", objects=None,
                   compare_reference=None, backdrop="dark", frames=None):
    size = max(128, min(768, int(size)))
    views = list(views) or ["three_quarter"]
    if frames and len(frames) * len(views) > 8:
        raise ToolError("frames x views must be at most 8 images")
    stamp = time.strftime("%Y%m%d-%H%M%S")
    out = project.renders_dir / f"preview-{stamp}.png"
    ref = None
    if compare_reference:
        ref = _scaled_reference(project, compare_reference, size, project.renders_dir / f"_ref-{stamp}.png")
    try:
        render_views(views, size, size, out, style=style, objects=objects, backdrop=backdrop, extra_first=ref,
                     anim_frames=frames)
    finally:
        if ref is not None:
            try:
                os.remove(ref)
            except OSError:
                pass
    data = out.read_bytes()
    return {"path": str(out), "views": views, "bytes": len(data)}, base64.b64encode(data).decode("ascii")
