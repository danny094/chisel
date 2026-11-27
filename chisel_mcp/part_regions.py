# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Automatic and stored parts on a mesh: body parts from a rig, colour regions, the per-face part attribute
and the helpers other modules use (face adjacency, label smoothing, face colours, part masks)."""

import time
import numpy as np
from .blender_ops import ToolError, ensure_object_mode, get_object, parse_color, r3, tri_count

from .texturing import _region_material

PART_ATTR = "chisel_part"
BODY_PARTS = {"head": "head", "neck": "head", "chest": "torso", "spine": "torso", "shoulder": "torso",
              "hips": "hips", "upper_arm": "arm", "forearm": "arm", "hand": "hand", "thigh": "leg", "shin": "leg",
              "foot": "foot"}


def _bone_part(bone):
    base, _, side = bone.partition(".")
    part = BODY_PARTS.get(base)
    return f"{part}.{side}" if part in ("arm", "hand", "leg", "foot") and side else part


def _mirror_name(name):
    return name[:-2] + (".R" if name.endswith(".L") else ".L") if name[-2:] in (".L", ".R") else name


def _loops(me):
    """(face of each loop, loop starts, loop totals)."""
    n = len(me.polygons)
    starts = np.empty(n, dtype=np.int64)
    totals = np.empty(n, dtype=np.int64)
    me.polygons.foreach_get("loop_start", starts)
    me.polygons.foreach_get("loop_total", totals)
    lf = np.empty(len(me.loops), dtype=np.int64)
    offsets = np.arange(len(me.loops)) - np.repeat(np.cumsum(totals) - totals, totals)
    lf[np.repeat(starts, totals) + offsets] = np.repeat(np.arange(n), totals)
    return lf, starts, totals


def _per_face_mean(values, lf, n):
    out = np.zeros((n,) + values.shape[1:], dtype=np.float64)
    np.add.at(out, lf, values)
    counts = np.bincount(lf, minlength=n).astype(np.float64)
    return out / np.maximum(counts, 1).reshape((-1,) + (1,) * (values.ndim - 1))


def _face_adjacency(me):
    """CSR (indptr, neighbors) of faces sharing an edge."""
    n = len(me.polygons)
    lf, _, _ = _loops(me)
    le = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("edge_index", le)
    order = np.argsort(le, kind="stable")
    le_s, lf_s = le[order], lf[order]
    same = le_s[1:] == le_s[:-1]
    a, b = lf_s[:-1][same], lf_s[1:][same]
    src, dst = np.concatenate([a, b]), np.concatenate([b, a])
    order = np.argsort(src, kind="stable")
    src, dst = src[order], dst[order]
    return np.searchsorted(src, np.arange(n + 1)), dst


def _smooth_labels(labels, k, adjacency, passes=2):
    indptr, nb = adjacency
    rows = np.repeat(np.arange(len(labels)), np.diff(indptr))
    for _ in range(passes):
        counts = np.zeros((len(labels), k), dtype=np.int32)
        np.add.at(counts, (rows, labels[nb]), 1)
        counts[np.arange(len(labels)), labels] += 2  # a face keeps its label unless clearly outvoted
        labels = counts.argmax(1)
    return labels


def _to_srgb(lin):
    lin = np.clip(lin, 0.0, 1.0)
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.power(lin, 1 / 2.4) - 0.055)


def _hex(srgb):
    return "#" + "".join(f"{int(round(float(c) * 255)):02X}" for c in np.clip(srgb, 0, 1))


def _material_source(mat):
    """(image, uv_map, None) when Base Color comes from an image, else (None, None, sRGB color)."""
    if mat is None:
        return None, None, np.array([0.6, 0.6, 0.6])
    tree = mat.node_tree
    bsdf = next((nd for nd in tree.nodes if nd.type == "BSDF_PRINCIPLED"), None) if tree else None
    if bsdf is None:
        return None, None, _to_srgb(np.array(mat.diffuse_color[:3]))
    inp = bsdf.inputs["Base Color"]
    if inp.is_linked:
        node = inp.links[0].from_node
        if node.type == "TEX_IMAGE" and node.image:
            vec = node.inputs["Vector"]
            uv = vec.links[0].from_node.uv_map if vec.is_linked and vec.links[0].from_node.type == "UVMAP" else None
            return node.image, uv, None
        if node.type == "VALTORGB":
            return None, None, _to_srgb(np.mean([e.color[:3] for e in node.color_ramp.elements], axis=0))
    return None, None, _to_srgb(np.array(inp.default_value[:3]))


def _face_colors(obj):
    """Mean sRGB color per face from the materials (images sampled at the face's UV) or vertex colors."""
    me = obj.data
    n = len(me.polygons)
    out = np.full((n, 3), 0.6)
    lf, _, _ = _loops(me)
    if not any(me.materials) and me.color_attributes.active_color is not None:
        attr = me.color_attributes.active_color
        col = np.empty(len(attr.data) * 4, dtype=np.float32)
        attr.data.foreach_get("color", col)
        col = col.reshape(-1, 4)[:, :3]
        if attr.domain == "POINT":
            vi = np.empty(len(me.loops), dtype=np.int64)
            me.loops.foreach_get("vertex_index", vi)
            col = col[vi]
        return _to_srgb(_per_face_mean(col, lf, n)), "vertex colors"
    mi = np.empty(n, dtype=np.int32)
    me.polygons.foreach_get("material_index", mi)
    pixels = {}
    for slot, mat in enumerate(me.materials):
        faces = mi == slot
        if not faces.any():
            continue
        img, uv_name, const = _material_source(mat)
        layer = me.uv_layers.get(uv_name) if uv_name else me.uv_layers.active
        if img is None or layer is None or not img.size[0]:
            out[faces] = const
            continue
        if img.name not in pixels:
            w, h = img.size
            px = np.empty(w * h * 4, dtype=np.float32)
            img.pixels.foreach_get(px)
            px = px.reshape(h, w, 4)[..., :3]
            pixels[img.name] = _to_srgb(px) if img.is_float else px  # 8-bit pixels are already sRGB
        px = pixels[img.name]
        uv = np.empty(len(me.loops) * 2, dtype=np.float32)
        layer.data.foreach_get("uv", uv)
        fuv = _per_face_mean(uv.reshape(-1, 2), lf, n)[faces]
        h, w = px.shape[:2]
        x = np.clip(fuv[:, 0] * w, 0, w - 1).astype(np.int64)
        y = np.clip(fuv[:, 1] * h, 0, h - 1).astype(np.int64)
        out[faces] = px[y, x]
    return out, "materials"


def _kmeans(x, k, weights, iters=15):
    rng = np.random.default_rng(0)
    p = weights / weights.sum()
    sample = x[rng.choice(len(x), min(len(x), 20000), replace=True, p=p)]
    cent = [sample[0]]
    for _ in range(1, k):  # k-means++ seeding
        d = np.min(((sample[:, None] - np.array(cent)[None]) ** 2).sum(-1), axis=1)
        if d.sum() <= 0:
            break
        cent.append(sample[rng.choice(len(sample), p=d / d.sum())])
    cent = np.array(cent)
    labels = np.zeros(len(x), dtype=np.int64)
    for _ in range(iters):
        labels = np.argmin(((x[:, None] - cent[None]) ** 2).sum(-1), axis=1)
        for j in range(len(cent)):
            sel = labels == j
            if sel.any():
                cent[j] = np.average(x[sel], axis=0, weights=weights[sel])
    return labels, cent


def _color_word(srgb):
    import colorsys

    h, s, v = colorsys.rgb_to_hsv(*[float(c) for c in srgb])
    if s < 0.18 or v < 0.12:
        return ("black" if v < 0.18 else "dark_gray" if v < 0.4 else "gray" if v < 0.65
                else "light_gray" if v < 0.85 else "white")
    hue = h * 360
    names = [(15, "red"), (40, "orange"), (65, "yellow"), (90, "olive"), (160, "green"), (195, "teal"),
             (255, "blue"), (290, "purple"), (335, "pink"), (361, "red")]
    word = next(name for limit, name in names if hue < limit)
    if word in ("orange", "red", "yellow") and s < 0.7 and (v < 0.55 or s < 0.5):
        word = "brown" if v < 0.55 else "tan"  # khaki, sand, leather
    return ("dark_" if v < 0.4 else "light_" if v > 0.85 and s < 0.45 else "") + word


def _store_parts(obj, labels, names, method):
    import json

    me = obj.data
    key = f"{PART_ATTR}_{method}"
    attr = me.attributes.get(key)
    if attr is not None and (attr.domain != "FACE" or attr.data_type != "INT"):
        me.attributes.remove(attr)
        attr = None
    attr = attr or me.attributes.new(key, "INT", "FACE")
    attr.data.foreach_set("value", labels.astype(np.int32))
    obj[f"chisel_parts_{method}"] = json.dumps(names)


def part_sets(obj):
    """{method: (labels per face, names)} for every regions_auto result still valid on this mesh."""
    import json

    out = {}
    if obj.type != "MESH":
        return out
    for method in ("body", "colors"):
        attr = obj.data.attributes.get(f"{PART_ATTR}_{method}")
        names = json.loads(obj.get(f"chisel_parts_{method}", "[]"))
        if attr is None or not names or len(attr.data) != len(obj.data.polygons):
            continue
        labels = np.empty(len(attr.data), dtype=np.int32)
        attr.data.foreach_get("value", labels)
        out[method] = (labels, names)
    from .marking import USER, load

    labels, names, _ = load(obj)  # parts the person painted in the viewer (-1 = unpainted)
    if names:
        out[USER] = (labels, names)
    return out


def parts_at(obj, face):
    return {method: names[labels[face]] for method, (labels, names) in part_sets(obj).items() if labels[face] >= 0}


def part_mask(obj, wanted, mirror=False):
    """Faces in the named parts: OR within body parts / color parts / painted parts, AND between the
    methods (['foot.L', 'foot.R', 'dark_brown'] = the dark brown faces of both feet)."""
    sets = part_sets(obj)
    if not sets:
        raise ToolError("The object has no parts: run regions_auto first")
    known = {}
    for method, (_, names) in sets.items():  # a painted name wins over the same automatic name
        for name in names:
            if method == "user" or name not in known:
                known[name] = method
    unknown = [w for w in wanted if w not in known]
    if unknown:
        raise ToolError(f"Unknown parts {unknown}; known: {', '.join(known)}")
    wanted = list(wanted) + ([_mirror_name(w) for w in wanted if _mirror_name(w) in known] if mirror else [])
    mask = np.ones(len(obj.data.polygons), dtype=bool)
    for method, (labels, names) in sets.items():
        mine = [names.index(w) for w in wanted if known[w] == method]
        if mine:
            mask &= np.isin(labels, mine)
    return mask


def _face_centers(obj):
    me = obj.data
    c = np.empty(len(me.polygons) * 3, dtype=np.float32)
    me.polygons.foreach_get("center", c)
    mw = np.array(obj.matrix_world)
    return c.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]


def regions_auto(object, method="body", count=6, smooth=2):
    """Split a mesh into named parts (body parts or color clusters) stored on the faces."""
    from .animation import _segment_distance, biped_bones

    ensure_object_mode()
    obj = get_object(object, mesh=True)
    me = obj.data
    n = len(me.polygons)
    if n == 0:
        raise ToolError("Mesh has no faces")
    t0 = time.time()
    centers = _face_centers(obj)
    colors, color_source = None, None
    if any(me.materials) or me.color_attributes.active_color is not None:
        colors, color_source = _face_colors(obj)
    if method == "body":
        bone_names = {g.index: g.name for g in obj.vertex_groups if _bone_part(g.name)}
        rigged = bool(bone_names) and any(m.type == "ARMATURE" for m in obj.modifiers)
        source = "rig weights" if rigged else "body shape"
        if rigged:
            names = sorted({_bone_part(name) for name in bone_names.values()})
            col_of = {gi: names.index(_bone_part(name)) for gi, name in bone_names.items()}
            vw = np.zeros((len(me.vertices), len(names)), dtype=np.float32)
            for v in me.vertices:
                for g in v.groups:
                    j = col_of.get(g.group)
                    if j is not None:
                        vw[v.index, j] += g.weight
            lf, _, _ = _loops(me)
            vi = np.empty(len(me.loops), dtype=np.int64)
            me.loops.foreach_get("vertex_index", vi)
            score = np.zeros((n, len(names)), dtype=np.float32)
            np.add.at(score, lf, vw[vi])
            labels = score.argmax(1)
        else:
            bones, _, _ = biped_bones(obj)
            segs = [(name, np.array(head), np.array(tail)) for name, (_, head, tail) in bones.items()
                    if _bone_part(name)]
            names = sorted({_bone_part(name) for name, _, _ in segs})
            dist = np.full((n, len(names)), np.inf)
            for name, a, b in segs:
                j = names.index(_bone_part(name))
                dist[:, j] = np.minimum(dist[:, j], _segment_distance(centers, a, b))
            labels = dist.argmin(1)
    elif method == "colors":
        if colors is None:
            raise ToolError("No colors to cluster: texture_project, paint_regions or vertex colors first")
        source = color_source
        k = int(max(2, min(int(count), 12)))
        areas = np.empty(n, dtype=np.float32)
        me.polygons.foreach_get("area", areas)
        labels, cent = _kmeans(np.sqrt(np.clip(colors, 0, 1)), k, areas.astype(np.float64) + 1e-12)
        names = [f"c{j}" for j in range(len(cent))]
    else:
        raise ToolError("method must be body or colors")
    if smooth:
        labels = _smooth_labels(labels, len(names), _face_adjacency(me), passes=int(smooth))
    counts = np.bincount(labels, minlength=len(names))
    used = [int(j) for j in np.argsort(-counts) if counts[j] > 0]  # biggest first, empty parts dropped
    remap = np.zeros(len(names), dtype=np.int64)
    for new, old in enumerate(used):
        remap[old] = new
    labels = remap[labels]
    names = [names[j] for j in used]
    if method == "colors":  # name clusters by their color: dark_green, dark_green_2, ...
        words = []
        for j in range(len(names)):
            word = _color_word(np.average(colors[labels == j], axis=0))
            dup = sum(1 for w in words if w == word or w.startswith(word + "_"))
            words.append(word if not dup else f"{word}_{dup + 1}")
        names = words
    _store_parts(obj, labels, names, method)
    parts = []
    for j, name in enumerate(names):
        sel = labels == j
        info = {"name": name, "faces": int(sel.sum()), "share": round(float(sel.mean()) * 100, 1),
                "min": r3(centers[sel].min(0)), "max": r3(centers[sel].max(0))}
        if colors is not None:
            info["color"] = _hex(np.average(colors[sel], axis=0))
        parts.append(info)
    return {"object": obj.name, "method": method, "source": source, "parts": parts,
            "seconds": round(time.time() - t0, 1),
            "note": "Stored on the faces next to the other method's parts. paint_regions {parts: [...]}: names of "
                    "one method add up, body and color names intersect (['foot.L', 'foot.R', 'dark_brown'] = "
                    "boots). Run again after changing the mesh (decimate, remesh)."}


def paint_at(project, object=None, annotation=None, point=None, select="auto", radius=None, mirror_x=False,
             name=None, colors=None, pattern="solid", scale=8, roughness=None, metallic=None, resolve=True,
             parts=None, parts_from="auto", min=None, max=None):  # noqa: A002 - schema names
    """Repaint the region under a clicked point (viewer annotation) with a new material."""
    from mathutils import Vector

    note = None
    if annotation:
        note = next((x for x in project.annotations("all") if x["id"] == annotation), None)
        if note is None:
            raise ToolError(f"Annotation {annotation} not found")
        ctx = note.get("context") or {}
        point = point or note.get("point")
        object = object or ctx.get("object")
        radius = radius or ctx.get("suggested_radius")
    if not point:
        raise ToolError("Give an annotation id or a point [x, y, z]")
    if not colors:
        raise ToolError("colors is required, e.g. ['#202020']")
    ensure_object_mode()
    obj = get_object(object, mesh=True)
    me = obj.data
    n = len(me.polygons)
    inv = obj.matrix_world.inverted()

    def hit_face(p):
        ok, _, _, index = obj.closest_point_on_mesh(inv @ Vector(p))
        if not ok:
            raise ToolError(f"No surface of {obj.name} near {p}")
        return index

    from .blender_ops import rest_pose

    points = [list(point)] + ([[-point[0], point[1], point[2]]] if mirror_x else [])
    with rest_pose(obj):
        hits = [hit_face(p) for p in points]
    mi = np.empty(n, dtype=np.int32)
    me.polygons.foreach_get("material_index", mi)
    has_parts = bool(part_sets(obj))
    hit_parts = [parts_at(obj, h) for h in hits]
    mode = select
    if mode == "auto":
        # stored parts win: after a first paint_at the model has several materials again
        mode = ("part" if parts or has_parts else "connected" if len(me.materials) > 1 else "radius")
    selected = np.zeros(n, dtype=bool)
    if mode == "part":
        if not has_parts:
            raise ToolError("No parts stored: run regions_auto first or use select connected/radius")
        if parts:
            selected = part_mask(obj, parts, mirror=mirror_x)
        else:
            use = ("body", "colors") if parts_from == "both" else (parts_from,)
            for found in hit_parts:
                if parts_from == "auto":  # the person's painted part first, else the body part
                    use = ("user",) if "user" in found else ("body",)
                names = [v for k, v in found.items() if k in use] or list(found.values())
                selected |= part_mask(obj, names, mirror=mirror_x)
    elif mode == "connected":
        indptr, nb = _face_adjacency(me)
        for h in hits:
            stack = [h]
            selected[h] = True
            while stack:
                f = stack.pop()
                for g in nb[indptr[f]:indptr[f + 1]]:
                    if not selected[g] and mi[g] == mi[h]:
                        selected[g] = True
                        stack.append(g)
        if selected.mean() > 0.6:
            raise ToolError("connected would repaint most of the model (one material everywhere, e.g. after "
                            "texture_bake): use select part (after regions_auto) or radius")
    elif mode == "radius":
        if not radius:
            raise ToolError("select radius needs radius (meters)")
        centers = _face_centers(obj)
        for p in points:
            selected |= np.linalg.norm(centers - np.array(p), axis=1) <= float(radius)
    else:
        raise ToolError("select must be auto, part, connected or radius")
    if min is not None or max is not None:  # keep only faces inside the box (and its mirror)
        lo = np.array([-np.inf if v is None else v for v in (min or [None] * 3)], dtype=np.float64)
        hi = np.array([np.inf if v is None else v for v in (max or [None] * 3)], dtype=np.float64)
        centers = _face_centers(obj)
        box = np.all((centers >= lo) & (centers <= hi), axis=1)
        if mirror_x:
            flipped = centers * np.array([-1.0, 1.0, 1.0])
            box |= np.all((flipped >= lo) & (flipped <= hi), axis=1)
        selected &= box
    if not selected.any():
        raise ToolError("Nothing selected: check parts, box or radius")
    label = name or (f"Fix_{annotation}" if annotation else "Paint")
    spec = {"colors": colors, "pattern": pattern, "scale": scale}
    if roughness is not None:
        spec["roughness"] = roughness
    if metallic is not None:
        spec["metallic"] = metallic
    wanted_name = f"{obj.name}_{label}"
    mat = _region_material(wanted_name, spec, tuple(obj.dimensions))
    slot = next((i for i, m in enumerate(me.materials) if m and m.name.split(".")[0] == wanted_name), None)
    if slot is None:
        me.materials.append(mat)
        slot = len(me.materials) - 1
    else:
        me.materials[slot] = mat  # same name again: the new colors replace the old ones
    mi[selected] = slot
    me.polygons.foreach_set("material_index", mi)
    me.update()
    baked = any(m and m.name.split(".")[0].endswith("_Baked") for m in me.materials)
    result = {"object": obj.name, "select": mode, "faces": int(selected.sum()), "material": mat.name,
              "parts_at_click": hit_parts if has_parts else None,
              "note": ("Run texture_bake again with ao 0 (the old image already has it) before file_export."
                       if baked else "Run texture_bake before file_export.")}
    if note and resolve:
        project.resolve_annotation(annotation, f"Repainted: {label}, {int(selected.sum())} faces ({mode})")
        result["annotation"] = f"{annotation} resolved"
    return result
