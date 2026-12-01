# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Project a sharp image onto a model as a real texture (exports to glTF as baseColorTexture)."""

import time
from pathlib import Path

import bpy
import numpy as np

from .blender_ops import ToolError, ensure_object_mode, get_object, parse_color, r3, tri_count

SIDES = {  # view -> (screen-right world axis, screen-up world axis, sign of right axis)
    "front": (0, 2, 1),
    "back": (0, 2, -1),
    "side": (1, 2, 1),
    "left": (1, 2, -1),
}


def _load(path):
    img = bpy.data.images.load(str(path), check_existing=False)
    try:
        w, h = img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        return px.reshape(h, w, 4)[::-1].copy()  # top row first
    finally:
        bpy.data.images.remove(img)


def _object_mask(rgba):
    if rgba[..., 3].min() < 0.99:
        return rgba[..., 3] > 0.5
    rgb = rgba[..., :3]
    border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
    bg = np.median(border, axis=0)
    return np.linalg.norm(rgb - bg, axis=-1) > 0.06


def _bleed(rgb, mask, steps=24):
    """Push object colors outward into the background so silhouette edges do not sample the backdrop."""
    out = rgb.copy()
    filled = mask.copy()
    for _ in range(steps):
        acc = np.zeros_like(out)
        cnt = np.zeros(mask.shape, dtype=np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            shifted = np.roll(np.roll(out, dy, 0), dx, 1)
            ok = np.roll(np.roll(filled, dy, 0), dx, 1)
            acc += shifted * ok[..., None]
            cnt += ok
        grow = (~filled) & (cnt > 0)
        out[grow] = acc[grow] / cnt[grow][:, None]
        filled |= grow
        if filled.all():
            break
    return out


def _blurred_copy(crop, target, small_w=12):
    """Tiny version of the texture; linear filtering turns it into soft color zones without details."""
    h, w = crop.shape[:2]
    small_h = max(2, round(small_w * h / w))
    blur = bpy.data.images.new(target.stem, w, h, alpha=False)
    blur.pixels.foreach_set(np.concatenate([crop[::-1], np.ones((h, w, 1), dtype=np.float32)], axis=2).ravel())
    blur.scale(small_w, small_h)
    blur.filepath_raw = str(target)
    blur.file_format = "PNG"
    blur.save()
    blur.filepath = str(target)
    return blur


def _view_crop(source, flip=False):
    rgba = _load(source)
    if flip:
        rgba = rgba[:, ::-1].copy()
    mask = _object_mask(rgba)
    ys, xs = np.nonzero(mask)
    if len(ys) < 100:
        raise ToolError(f"Could not find the object in {Path(source).name} (needs a plain background or transparency)")
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    return _bleed(rgba[y0:y1, x0:x1, :3], mask[y0:y1, x0:x1])


def _save_image(crop, target, max_size):
    h, w = crop.shape[:2]
    img = bpy.data.images.new(target.stem, w, h, alpha=False)
    img.pixels.foreach_set(np.concatenate([crop[::-1], np.ones((h, w, 1), dtype=np.float32)], axis=2).ravel())
    scale = min(1.0, max_size / max(h, w))
    if scale < 1.0:
        img.scale(max(1, int(w * scale)), max(1, int(h * scale)))
    img.filepath_raw = str(target)
    img.file_format = "PNG"
    img.save()
    img.filepath = str(target)
    return img


def _planar_uv(obj, view, name):
    me, mw = obj.data, obj.matrix_world
    ax_r, ax_u, sign = SIDES[view]
    co = np.array([tuple(mw @ v.co) for v in me.vertices])
    r_vals, u_vals = co[:, ax_r] * sign, co[:, ax_u]
    layer = me.uv_layers.get(name) or me.uv_layers.new(name=name)
    loop_vi = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", loop_vi)
    uv = np.stack([(r_vals[loop_vi] - r_vals.min()) / max(np.ptp(r_vals), 1e-6),
                   (u_vals[loop_vi] - u_vals.min()) / max(np.ptp(u_vals), 1e-6)], axis=1)
    layer.data.foreach_set("uv", uv.astype(np.float32).ravel())
    return layer


def _image_material(name, img, uv_name, roughness=0.8):
    mat = bpy.data.materials.new(name)
    try:
        mat.use_nodes = True
    except (AttributeError, TypeError):
        pass
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = roughness
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = "EXTEND"
    uvmap = nodes.new("ShaderNodeUVMap")
    uvmap.uv_map = uv_name
    links.new(uvmap.outputs["UV"], tex.inputs["Vector"])
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def _facing(obj, view):
    me, mw = obj.data, obj.matrix_world
    ax_r, ax_u, sign = SIDES[view]
    e_r, e_u = np.zeros(3), np.zeros(3)
    e_r[ax_r], e_u[ax_u] = sign, 1.0
    toward = np.cross(e_r, e_u)
    normals = np.empty(len(me.polygons) * 3, dtype=np.float32)
    me.polygons.foreach_get("normal", normals)
    normals = normals.reshape(-1, 3) @ np.array(mw.to_3x3()).T
    normals /= np.linalg.norm(normals, axis=1, keepdims=True) + 1e-9
    return normals @ toward


def _extra_view_sources(project, obj, main_view, views):
    """[(view, path)] for additional views: explicit list or the project's references marked with a view."""
    out = []
    if views == "none":
        return out
    if isinstance(views, list):
        for item in views:
            v = item.get("view")
            path = item.get("image_path") or (project.reference_file(item["reference_id"])
                                              if item.get("reference_id") else None)
            if v not in SIDES or v == main_view or not path or not Path(path).is_file():
                raise ToolError(f"views entry needs view ({', '.join(SIDES)}, not the main view) and an existing "
                                f"image_path or reference_id: {item}")
            out.append((v, str(path), False))
        return out
    for ref in project.references():  # auto
        v = ref.get("view")
        if v in SIDES and v != main_view and ref.get("object") in (None, "", obj.name):
            path = project.reference_file(ref["id"])
            if path and v not in [o[0] for o in out]:
                out.append((v, str(path), False))
    # one side photo also covers the other side of a left/right symmetric model (mirrored)
    have = [o[0] for o in out]
    for a, b in (("side", "left"), ("left", "side")):
        if a in have and b not in have and b != main_view and _symmetry_x(obj) > 0.9:
            out.append((b, next(o[1] for o in out if o[0] == a), True))
    return out


def _symmetry_x(obj, samples=4000):
    """Share of sampled vertices that have a mirror partner across the object's local X=0 plane."""
    from mathutils.kdtree import KDTree

    verts = obj.data.vertices
    if not len(verts):
        return 0.0
    tree = KDTree(len(verts))
    for i, v in enumerate(verts):
        tree.insert(v.co, i)
    tree.balance()
    step = max(1, len(verts) // samples)
    tol = max(obj.dimensions) * 0.01 / max(max(obj.scale), 1e-6)
    hits = total = 0
    for i in range(0, len(verts), step):
        co = verts[i].co.copy()
        co.x = -co.x
        _, _, dist = tree.find(co)
        hits += dist <= tol
        total += 1
    return hits / total


def texture_project(project, object, image_path=None, view="front", max_size=2048, back="blur", views="auto"):
    ensure_object_mode()
    if back not in ("blur", "base", "mirror"):
        raise ToolError("back must be blur, base or mirror")
    obj = get_object(object, mesh=True)
    source = image_path or obj.get("chisel_source_image")
    if not source or not Path(source).is_file():
        raise ToolError("No image: pass image_path (best: a cut-out image of the object) or generate the object "
                        "with asset_generate, which remembers its prepared input image")
    if view not in SIDES:
        raise ToolError(f"view must be one of {', '.join(SIDES)}")
    rgba = _load(source)
    mask = _object_mask(rgba)
    ys, xs = np.nonzero(mask)
    if len(ys) < 100:
        raise ToolError("Could not find the object in the image (needs a plain background or transparency)")
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    crop = _bleed(rgba[y0:y1, x0:x1, :3], mask[y0:y1, x0:x1])
    h, w = crop.shape[:2]
    scale = min(1.0, max_size / max(h, w))
    tex_dir = project.root / "textures"
    tex_dir.mkdir(exist_ok=True)
    target = tex_dir / f"{obj.name}_{view}_{time.strftime('%H%M%S')}.png"
    img = bpy.data.images.new(target.stem, w, h, alpha=False)
    flat = np.concatenate([crop[::-1], np.ones((h, w, 1), dtype=np.float32)], axis=2)
    img.pixels.foreach_set(flat.ravel())
    if scale < 1.0:
        img.scale(max(1, int(w * scale)), max(1, int(h * scale)))
    img.filepath_raw = str(target)
    img.file_format = "PNG"
    img.save()
    img.filepath = str(target)

    # planar projection: object's bounding box in this view maps onto the cropped image
    me = obj.data
    mw = obj.matrix_world
    ax_r, ax_u, sign = SIDES[view]
    co = np.array([tuple(mw @ v.co) for v in me.vertices])
    r_vals = co[:, ax_r] * sign
    u_vals = co[:, ax_u]
    rmin, rmax = r_vals.min(), r_vals.max()
    umin, umax = u_vals.min(), u_vals.max()
    uv_layer = me.uv_layers.get("Projection") or me.uv_layers.new(name="Projection")
    me.uv_layers.active = uv_layer
    uv_layer.active_render = True
    loop_vi = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", loop_vi)
    uv = np.stack([(r_vals[loop_vi] - rmin) / max(rmax - rmin, 1e-6),
                   (u_vals[loop_vi] - umin) / max(umax - umin, 1e-6)], axis=1)
    uv_layer.data.foreach_set("uv", uv.astype(np.float32).ravel())

    mat = bpy.data.materials.new(f"{obj.name}_Projected")
    try:
        mat.use_nodes = True
    except (AttributeError, TypeError):
        pass
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.8
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = "EXTEND"
    uvmap = nodes.new("ShaderNodeUVMap")
    uvmap.uv_map = "Projection"
    links.new(uvmap.outputs["UV"], tex.inputs["Vector"])
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    me.materials.clear()
    me.materials.append(mat)
    base = list(np.median(crop[mask[y0:y1, x0:x1]], axis=0)) if mask[y0:y1, x0:x1].any() else [0.5, 0.5, 0.5]
    mat.diffuse_color = tuple(base + [1.0])
    # faces the projection only grazes would get streaks: give them a calm base color instead
    side = bpy.data.materials.new(f"{obj.name}_Sides")
    side.diffuse_color = tuple(base + [1.0])
    try:
        side.use_nodes = True
    except (AttributeError, TypeError):
        pass
    sb = next(n for n in side.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    sb.inputs["Base Color"].default_value = tuple(base + [1.0])
    sb.inputs["Roughness"].default_value = 0.85
    me.materials.append(side)
    # direction from the model toward the viewer: screen-right x screen-up
    e_r, e_u = np.zeros(3), np.zeros(3)
    e_r[ax_r], e_u[ax_u] = sign, 1.0
    toward = np.cross(e_r, e_u)
    normals = np.empty(len(me.polygons) * 3, dtype=np.float32)
    me.polygons.foreach_get("normal", normals)
    normals = normals.reshape(-1, 3) @ np.array(mw.to_3x3()).T
    normals /= np.linalg.norm(normals, axis=1, keepdims=True) + 1e-9
    facing = normals @ toward
    index = np.where(np.abs(facing) < 0.3, 1, 0)
    if back == "base":
        index[facing <= -0.3] = 1
    elif back == "blur":
        blur = _blurred_copy(crop,tex_dir / f"{target.stem}_back.png")
        bm = bpy.data.materials.new(f"{obj.name}_Back")
        bm.diffuse_color = tuple(base + [1.0])
        try:
            bm.use_nodes = True
        except (AttributeError, TypeError):
            pass
        bb = next(n for n in bm.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        bb.inputs["Roughness"].default_value = 0.85
        btex = bm.node_tree.nodes.new("ShaderNodeTexImage")
        btex.image = blur
        btex.extension = "EXTEND"
        btex.interpolation = "Linear"
        buv = bm.node_tree.nodes.new("ShaderNodeUVMap")
        buv.uv_map = "Projection"
        bm.node_tree.links.new(buv.outputs["UV"], btex.inputs["Vector"])
        bm.node_tree.links.new(btex.outputs["Color"], bb.inputs["Base Color"])
        me.materials.append(bm)
        index[facing <= -0.3] = 2
    # more photos (back/side/left references): each face takes the view it looks at most directly
    best = np.where(index == 0, facing, 0.3)
    used = []
    for extra_view, extra_path, flip in _extra_view_sources(project, obj, view, views):
        extra_crop = _view_crop(extra_path, flip)
        extra_img = _save_image(extra_crop, tex_dir / f"{obj.name}_{extra_view}_{time.strftime('%H%M%S')}.png",
                                max_size)
        uv_name = f"Proj_{extra_view}"
        _planar_uv(obj, extra_view, uv_name)
        me.materials.append(_image_material(f"{obj.name}_Projected_{extra_view}", extra_img, uv_name))
        slot = len(me.materials) - 1
        extra_facing = _facing(obj, extra_view)
        take = extra_facing > best
        index[take] = slot
        best = np.maximum(best, extra_facing)
        used.append({"view": extra_view, "image": Path(extra_path).name, "mirrored": flip,
                     "faces": int(take.sum())})
    me.uv_layers.active = me.uv_layers["Projection"]
    me.polygons.foreach_set("material_index", index.astype(np.int32))
    me.update()
    back_note = {"blur": "the back gets soft colors of the image without details",
                 "base": "the back gets one plain color", "mirror": "the back repeats the image mirrored"}[back]
    return {"object": obj.name, "texture": str(target), "texture_size": list(img.size), "view": view,
            "material": mat.name, "back": back,
            "faces": {"projected": int((index == 0).sum()), "sides": int((index == 1).sum()),
                      "back": int((index == 2).sum()) if back == "blur" else 0},
            "extra_views": used,
            "note": f"Sharp where the view sees the surface; grazing sides get a plain color, {back_note}. "
                    "Good for front-facing characters and props."}


def _region_material(name, spec, dims=(1.0, 1.0, 1.0)):
    colors = [parse_color(c) for c in spec.get("colors") or ["#999999"]]
    pattern = spec.get("pattern", "solid")
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = tuple(colors[0] + [1.0])
    try:
        mat.use_nodes = True
    except (AttributeError, TypeError):
        pass
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = float(spec.get("roughness", 0.75))
    bsdf.inputs["Metallic"].default_value = float(spec.get("metallic", 0.0))
    if pattern == "solid" or len(colors) < 2:
        bsdf.inputs["Base Color"].default_value = tuple(colors[0] + [1.0])
        return mat
    # Generated = undeformed mesh coordinates (stay glued to the surface while a rig moves it), scaled to meters
    coord = nodes.new("ShaderNodeTexCoord")
    mapping = nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = tuple(max(d, 1e-3) for d in dims)
    links.new(coord.outputs["Generated"], mapping.inputs["Vector"])
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = float(spec.get("scale", 8))
    noise.inputs["Detail"].default_value = 3.0 if pattern == "camo" else 8.0
    noise.inputs["Roughness"].default_value = 0.55
    links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
    ramp = nodes.new("ShaderNodeValToRGB")
    elements = ramp.color_ramp.elements
    if pattern == "camo":
        ramp.color_ramp.interpolation = "CONSTANT"
        stops = [0.0, 0.45, 0.55, 0.62][:len(colors)]
    else:
        stops = [0.35, 0.65]
        colors = colors[:2]
    while len(elements) < len(colors):
        elements.new(0.5)
    for element, pos, color in zip(elements, stops, colors):
        element.position = pos
        element.color = tuple(color + [1.0])
    links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    if pattern == "noise" or pattern == "camo":  # fabric-like small bumps keep surfaces from looking like plastic
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.15
        fine = nodes.new("ShaderNodeTexNoise")
        fine.inputs["Scale"].default_value = 180.0
        links.new(mapping.outputs["Vector"], fine.inputs["Vector"])
        links.new(fine.outputs["Fac"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def paint_regions(object, regions, base=None):
    """Assign one material per region (world-space boxes by face center); later regions win."""
    ensure_object_mode()
    obj = get_object(object, mesh=True)
    me = obj.data
    n = len(me.polygons)
    centers = np.empty(n * 3, dtype=np.float32)
    me.polygons.foreach_get("center", centers)
    mw = np.array(obj.matrix_world)
    centers = centers.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]
    dims = tuple(obj.dimensions)
    keep = base is None and any(me.materials)  # textured model: only the regions change, the rest stays
    if keep:
        index = np.empty(n, dtype=np.int32)
        me.polygons.foreach_get("material_index", index)
    else:
        base = base or {"colors": ["#8A8A8A"]}
        me.materials.clear()
        me.materials.append(_region_material(f"{obj.name}_Base", base, dims))
        index = np.zeros(n, dtype=np.int32)
    before = index.copy()
    slots = []
    counts = {}
    for i, region in enumerate(regions, start=1):
        lo = np.array([-np.inf if v is None else v for v in (region.get("min") or [None] * 3)], dtype=np.float64)
        hi = np.array([np.inf if v is None else v for v in (region.get("max") or [None] * 3)], dtype=np.float64)
        in_parts = mirrored_parts = np.ones(n, dtype=bool)
        if region.get("parts"):
            from .part_regions import part_mask  # here, not at the top: part_regions imports from this module
            in_parts = mirrored_parts = part_mask(obj, region["parts"], mirror=bool(region.get("mirror_x")))
        inside = np.all((centers >= lo) & (centers <= hi), axis=1) & in_parts
        if region.get("mirror_x"):
            flipped = centers * np.array([-1.0, 1.0, 1.0])
            inside |= np.all((flipped >= lo) & (flipped <= hi), axis=1) & mirrored_parts
        name = region.get("name") or f"Region{i}"
        mat = _region_material(f"{obj.name}_{name}", region, dims)
        slot = next((j for j, m in enumerate(me.materials)
                     if keep and m and m.name.split(".")[0] == f"{obj.name}_{name}"), None)
        if slot is None:
            me.materials.append(mat)
            slot = len(me.materials) - 1
        else:
            me.materials[slot] = mat  # same region name again: new colors replace the old ones
        index[inside] = slot
        slots.append((name, slot))
        counts[name] = int(inside.sum())
    me.polygons.foreach_set("material_index", index)
    me.update()
    final = {("unchanged" if keep else "base"): int(((index == before) if keep else (index == 0)).sum())}
    for name, slot in slots:
        final[name] = int((index == slot).sum())
    empty = [k for k, v in final.items() if v == 0 and k not in ("base", "unchanged")]
    return {"object": obj.name, "faces": final, "empty_regions": empty,
            "note": ("Kept the existing materials outside the regions (pass base to start from one plain color). "
                     if keep else "") + "Procedural materials: sharp in Blender. Run texture_bake (ao 0 on an "
                    "already baked model) before file_export so glTF gets the pattern as an image."}


def _set_active_only(obj):
    for other in bpy.context.view_layer.objects:
        other.select_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def _bake_target(mats, image):
    """Make `image` the active (bake target) node in every material; returns the temp nodes."""
    temp = []
    for mat in mats:
        if mat is None or not mat.node_tree:
            continue
        node = mat.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        mat.node_tree.nodes.active = node
        temp.append((mat, node))
    return temp


def texture_bake(project, object, size=2048, normal=True, margin=8, roughness_map=True, ao=None, source=None,
                 extrusion=None):
    """Bake the object's materials (procedural, projected, several slots) into one image texture for export; with
    a source (default for nets from mask_densify): color, details and roughness of that original instead."""
    import contextlib

    from . import bake_source
    from .blender_ops import op_ctx

    ensure_object_mode()
    obj = get_object(object, mesh=True)
    me = obj.data
    src = bake_source.resolve(obj, source)
    if ao is None:  # a generated original usually has its shading in the texture already
        ao = 0.0 if src is not None else 0.6
    if src is not None and not any(me.materials):
        me.materials.append(bpy.data.materials.new(f"{obj.name}_BakeTarget"))
    mats = [m for m in me.materials if m]
    if not mats:
        raise ToolError("Object has no materials to bake: use paint_regions, texture_project or material_set first "
                        "(or give source = the object to take the color from)")
    for mat in mats:
        try:
            mat.use_nodes = True
        except (AttributeError, TypeError):
            pass
    size = int(size)
    t0 = time.time()
    scene = bpy.context.scene
    old_engine = scene.render.engine
    _set_active_only(obj)
    if me.uv_layers.get("Baked"):  # re-bake (e.g. after paint_at): keep the old layout as the source
        old = me.uv_layers.get("Baked_prev")
        if old:
            me.uv_layers.remove(old)
        me.uv_layers["Baked"].name = "Baked_prev"
        for mat in mats:
            for node in mat.node_tree.nodes:
                if node.type in ("UVMAP", "NORMAL_MAP") and node.uv_map == "Baked":
                    node.uv_map = "Baked_prev"
    uv = me.uv_layers.new(name="Baked")
    me.uv_layers.active = uv
    with op_ctx():
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.002)
        bpy.ops.object.mode_set(mode="OBJECT")
    t_uv = time.time() - t0
    tex_dir = project.root / "textures"
    tex_dir.mkdir(exist_ok=True)
    stamp = time.strftime("%H%M%S")
    roughness = bake_source.roughness_of(src.data.materials if src is not None else mats)
    ext = ray = None
    if src is not None:
        ext, ray = bake_source.reach(obj, src, extrusion)
    from_src = {"use_selected_to_active": True, "cage_extrusion": ext, "max_ray_distance": ray} if src else {}
    results = {}
    try:
        scene.render.engine = "CYCLES"
        scene.render.bake.margin = int(margin)
        jobs = [("color", "DIFFUSE")] + ([("normal", "NORMAL")] if normal else []) \
            + ([("roughness", "ROUGHNESS")] if roughness_map else []) + ([("ao", "AO")] if ao and ao > 0 else [])
        for kind, bake_type in jobs:
            scene.cycles.samples = 16 if kind == "ao" else 1
            image = bpy.data.images.new(f"{obj.name}_{kind}_{stamp}", size, size, alpha=False)
            if kind != "color":
                image.colorspace_settings.name = "Non-Color"
            temp = _bake_target(mats, image)
            picked = bake_source.selected_with(obj, src, ray_hidden=kind == "ao") if src is not None \
                else contextlib.nullcontext()
            try:
                with picked, op_ctx():
                    if kind == "color":
                        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, uv_layer="Baked",
                                            margin=int(margin), use_clear=True, **from_src)
                    elif kind == "normal":
                        bpy.ops.object.bake(type="NORMAL", normal_space="TANGENT", uv_layer="Baked",
                                            margin=int(margin), use_clear=True, **from_src)
                    else:
                        bpy.ops.object.bake(type=bake_type, uv_layer="Baked", margin=int(margin), use_clear=True,
                                            **from_src)
            finally:
                for mat, node in temp:
                    mat.node_tree.nodes.remove(node)
            target = tex_dir / f"{image.name}.png"
            image.filepath_raw = str(target)
            image.file_format = "PNG"
            image.save()
            image.filepath = str(target)
            results[kind] = image
    finally:
        scene.render.engine = old_engine
    if "ao" in results:
        # darken creases in the color image itself: glTF viewers and engines show it without extra setup
        n = size * size * 4
        col = np.empty(n, dtype=np.float32)
        occ = np.empty(n, dtype=np.float32)
        results["color"].pixels.foreach_get(col)
        results["ao"].pixels.foreach_get(occ)
        factor = 1.0 - float(ao) * (1.0 - occ.reshape(-1, 4)[:, :1])
        col = col.reshape(-1, 4)
        col[:, :3] *= factor
        results["color"].pixels.foreach_set(col.ravel())
        results["color"].save()
    mat = bpy.data.materials.new(f"{obj.name}_Baked")
    try:
        mat.use_nodes = True
    except (AttributeError, TypeError):
        pass
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = float(np.median(roughness)) if roughness else 0.8
    uvmap = nodes.new("ShaderNodeUVMap")
    uvmap.uv_map = "Baked"
    color = nodes.new("ShaderNodeTexImage")
    color.image = results["color"]
    links.new(uvmap.outputs["UV"], color.inputs["Vector"])
    links.new(color.outputs["Color"], bsdf.inputs["Base Color"])
    if "roughness" in results:
        rtex = nodes.new("ShaderNodeTexImage")
        rtex.image = results["roughness"]
        links.new(uvmap.outputs["UV"], rtex.inputs["Vector"])
        split = nodes.new("ShaderNodeSeparateColor")  # glTF reads roughness from the green channel
        links.new(rtex.outputs["Color"], split.inputs["Color"])
        links.new(split.outputs["Green"], bsdf.inputs["Roughness"])
    if "normal" in results:
        ntex = nodes.new("ShaderNodeTexImage")
        ntex.image = results["normal"]
        links.new(uvmap.outputs["UV"], ntex.inputs["Vector"])
        nmap = nodes.new("ShaderNodeNormalMap")
        nmap.uv_map = "Baked"
        links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    me.materials.clear()
    for old in mats:  # earlier bakes and paints nobody uses any more
        if old.users == 0:
            bpy.data.materials.remove(old)
    mat.name = f"{obj.name}_Baked"
    me.materials.append(mat)
    me.polygons.foreach_set("material_index", np.zeros(len(me.polygons), dtype=np.int32))
    for layer in list(me.uv_layers):  # glTF exports every UV map; keep only the one the texture uses
        if layer.name != "Baked":
            me.uv_layers.remove(layer)
    me.uv_layers.active = me.uv_layers["Baked"]
    me.uv_layers["Baked"].active_render = True
    me.update()
    return {"object": obj.name, "material": mat.name, "size": size,
            "textures": {k: str(Path(v.filepath)) for k, v in results.items()},
            "ao_in_color": float(ao) if "ao" in results else 0.0,
            "seconds": {"uv": round(t_uv, 1), "total": round(time.time() - t0, 1)},
            **({"source": src.name, "ray_reach_m": round(ext, 4)} if src is not None else {}),
            "note": "One material with baked color (and normal) images: exports to glTF as it looks in Blender."
                    + (f" Color and details taken from '{src.name}' (it stays as it is)." if src is not None else "")}
