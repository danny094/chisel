# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Parts the person paints in the viewer (paint mode): stored per face next to regions_auto's parts.

The viewer shows the model in its rest pose, so painted points are rest-pose world coordinates and match
the base mesh (obj.data) directly. Every stroke is applied at once; `finish` makes one checkpoint.
"""

import json
import re

import numpy as np

from .blender_ops import ToolError, ensure_object_mode, mesh_objects

USER = "user"
ATTR = "chisel_part_user"
NAMES = "chisel_parts_user"
COLORS = "chisel_parts_user_colors"
PALETTE = ["#E5534B", "#4B8BF5", "#6CC644", "#E8A47C", "#B37FEB", "#F2C94C", "#3FC1C9", "#F06292",
           "#8D6E63", "#9CCC65", "#FF8A65", "#7986CB"]
_undo = []         # [(object name, labels, names, colors), ...] newest last
_color_cache = {}  # object name -> (key, face colors)
_dirty = set()     # objects changed since the last checkpoint


def _sanitize(name):  # three.js GLTFLoader node names: spaces -> _, drops [ ] . : /
    return re.sub(r"[\[\]\.:/]", "", re.sub(r"\s", "_", name))


def find_object(name):
    if isinstance(name, (list, tuple)):  # the viewer sends its mesh name and the parent's
        for candidate in name:
            try:
                return find_object(candidate)
            except ToolError:
                pass
        raise ToolError(f"No mesh object {name}")
    if not name:
        raise ToolError("object is required")
    objs = mesh_objects()
    for o in objs:
        if o.name == name:
            return o
    for o in objs:
        if _sanitize(o.name) == name or name.startswith(_sanitize(o.name) + "_"):
            return o
    raise ToolError(f"No mesh object '{name}'")


def _centers(obj):
    me = obj.data
    c = np.empty(len(me.polygons) * 3, dtype=np.float64)
    me.polygons.foreach_get("center", c)
    mw = np.array(obj.matrix_world)
    return c.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]


def _tris(obj, labels):
    """The part of every triangle in the order the glTF export writes them (Blender's loop triangles, one group
    per used material = one glTF primitive), so the viewer colors exactly the stored faces instead of guessing
    from nearby points. `check` holds a few triangle centers (world) to confirm the order on the viewer side."""
    import base64

    me = obj.data
    me.calc_loop_triangles()
    lt = me.loop_triangles
    nt = len(lt)
    poly = np.empty(nt, dtype=np.int64)
    lt.foreach_get("polygon_index", poly)
    mat = np.empty(nt, dtype=np.int64)
    lt.foreach_get("material_index", mat)
    tv = np.empty(nt * 3, dtype=np.int64)
    lt.foreach_get("vertices", tv)
    P = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", P)
    mw = np.array(obj.matrix_world)
    P = P.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]
    C = P[tv.reshape(-1, 3)].mean(1)
    tl = (labels[poly] + 1).astype("<u2")  # 0 = no part
    groups = []
    for m in np.unique(mat):  # the exporter makes one primitive per used material, in slot order
        sel = np.flatnonzero(mat == m)
        probe = sel[[0, len(sel) // 2, len(sel) - 1]]
        groups.append({"count": int(len(sel)), "labels": base64.b64encode(tl[sel].tobytes()).decode(),
                       "check": np.round(C[probe], 5).tolist()})
    return groups


def load(obj):
    """(labels per face, -1 = none; names; {name: color})."""
    me = obj.data
    n = len(me.polygons)
    attr = me.attributes.get(ATTR)
    names = json.loads(obj.get(NAMES, "[]"))
    colors = json.loads(obj.get(COLORS, "{}"))
    labels = np.full(n, -1, dtype=np.int32)
    if attr is not None and len(attr.data) == n and attr.domain == "FACE" and attr.data_type == "INT":
        attr.data.foreach_get("value", labels)
        labels[labels >= len(names)] = -1
    return labels, names, colors


def _save(obj, labels, names, colors):
    used = sorted({int(x) for x in np.unique(labels) if x >= 0})
    remap = np.full(len(names) + 1, -1, dtype=np.int32)
    for new, old in enumerate(used):
        remap[old] = new
    labels = np.where(labels >= 0, remap[np.maximum(labels, 0)], -1).astype(np.int32)
    names = [names[i] for i in used]
    colors = {k: v for k, v in colors.items() if k in names}
    me = obj.data
    attr = me.attributes.get(ATTR)
    if attr is not None and (attr.domain != "FACE" or attr.data_type != "INT"):
        me.attributes.remove(attr)
        attr = None
    attr = attr or me.attributes.new(ATTR, "INT", "FACE")
    attr.data.foreach_set("value", labels)
    obj[NAMES] = json.dumps(names)
    obj[COLORS] = json.dumps(colors)
    me.update()
    return labels, names, colors


def _face_colors(obj):
    from .part_regions import _face_colors as sample

    me = obj.data
    key = (len(me.polygons), tuple(m.name if m else "" for m in me.materials))
    hit = _color_cache.get(obj.name)
    if hit and hit[0] == key:
        return hit[1]
    colors, _ = sample(obj)
    colors = np.sqrt(np.clip(np.asarray(colors, dtype=np.float64), 0, 1))
    _color_cache[obj.name] = (key, colors)
    return colors


def _nearest_face(centers, p):
    return int(np.argmin(((centers - np.asarray(p, dtype=np.float64)) ** 2).sum(1)))


def _fill(obj, labels, seed, label, tolerance, crease_deg=25.0):
    """Grow from the seed face over neighbours of similar color that meet without a sharp fold (helmet rim,
    boot edge); stop at faces another label owns."""
    from .part_regions import _face_adjacency

    me = obj.data
    colors = _face_colors(obj)
    indptr, nb = _face_adjacency(me)
    normals = np.empty(len(me.polygons) * 3, dtype=np.float64)
    me.polygons.foreach_get("normal", normals)
    normals = normals.reshape(-1, 3)
    min_dot = np.cos(np.radians(crease_deg))
    ok = np.linalg.norm(colors - colors[seed], axis=1) <= tolerance
    ok &= (labels < 0) | (labels == label) | (labels == labels[seed])
    sel = np.zeros(len(labels), dtype=bool)
    sel[seed] = True
    frontier = np.array([seed])
    while frontier.size:
        lens = indptr[frontier + 1] - indptr[frontier]
        idx = np.repeat(indptr[frontier] - np.cumsum(lens) + lens, lens) + np.arange(lens.sum())
        src, cand = np.repeat(frontier, lens), nb[idx]
        keep = ok[cand] & ~sel[cand] & ((normals[src] * normals[cand]).sum(1) >= min_dot)
        cand = np.unique(cand[keep])
        sel[cand] = True
        frontier = cand
    return sel


def stroke(object, op, mirror_x=False):
    """Apply one paint op: {kind: brush|fill|erase, label, points|point, radius, tolerance}."""
    ensure_object_mode()
    obj = find_object(object)
    labels, names, colors = load(obj)
    before = (obj.name, labels.copy(), list(names), dict(colors))
    centers = _centers(obj)
    kind = op.get("kind", "brush")
    name = str(op.get("label") or "").strip()[:40]
    if kind != "erase" and not name:
        raise ToolError("label is required")
    if kind != "erase":
        if name not in names:
            names.append(name)
        if name not in colors:
            colors[name] = op.get("color") or PALETTE[(len(colors)) % len(PALETTE)]
        idx = names.index(name)
    else:
        idx = -1
    flip = np.array([-1.0, 1.0, 1.0])
    sel = np.zeros(len(labels), dtype=bool)
    if kind in ("brush", "erase"):
        pts = np.asarray(op.get("points") or [], dtype=np.float64).reshape(-1, 3)
        if not len(pts):
            raise ToolError("points are required")
        if mirror_x:
            pts = np.concatenate([pts, pts * flip])
        r2 = float(op.get("radius", 0.03)) ** 2
        lo, hi = pts.min(0) - r2 ** 0.5, pts.max(0) + r2 ** 0.5
        near = np.flatnonzero(np.all((centers >= lo) & (centers <= hi), axis=1))
        sub = centers[near]
        hitmask = np.zeros(len(near), dtype=bool)
        seeds = set()
        for i in range(0, len(pts), 64):
            d = ((sub[:, None, :] - pts[None, i:i + 64, :]) ** 2).sum(2)
            hitmask |= (d <= r2).any(1)
            if len(near):
                seeds.update(near[d.argmin(0)].tolist())  # the face under each brush point
        inside = np.zeros(len(labels), dtype=bool)
        inside[near[hitmask]] = True
        # only what hangs together with the surface under the brush: a dab on one finger does not reach the next
        # finger, the thigh does not catch the other leg (spatially close, but not connected within the brush)
        sel = _connected(obj, inside, [s for s in seeds if inside[s]])
    elif kind == "fill":
        point = op.get("point")
        if not point:
            raise ToolError("point is required")
        tol = float(op.get("tolerance", 0.25))  # 2 = shape only (same pattern on both sides of the border)
        seeds = [point] + ([list(np.asarray(point) * flip)] if mirror_x else [])
        crease = float(op.get("crease", 25))
        for p in seeds:
            sel |= _fill(obj, labels, _nearest_face(centers, p), idx, tol, crease)
        if sel.mean() > 0.5 and len(labels) > 30000:  # a separate small object may well be one part
            raise ToolError("Filling would cover more than half of the model, there is no clear edge there. "
                            "Paint the border with the brush first, then fill inside, or lower “Edge from”.")
    else:
        raise ToolError("kind must be brush, fill or erase")
    _undo.append(before)
    del _undo[:-40]
    labels[sel] = idx
    labels, names, colors = _save(obj, labels, names, colors)
    _dirty.add(obj.name)
    return {"object": obj.name, "label": name or None, "faces": int(sel.sum()),
            "centers": np.round(centers[sel], 3).tolist() if kind == "fill" else None,
            "parts": summary(obj, labels, names, colors), "names": list(names), "tris": _tris(obj, labels)}


_adjacency = {}  # object name -> (face count, CSR adjacency)


def _connected(obj, inside, seeds):
    """faces of `inside` reachable from `seeds` over shared edges, staying inside"""
    from .part_regions import _face_adjacency

    n = len(inside)
    cached = _adjacency.get(obj.name)
    if cached is None or cached[0] != n:
        cached = (n, _face_adjacency(obj.data))
        _adjacency[obj.name] = cached
    indptr, nb = cached[1]
    out = np.zeros(n, dtype=bool)
    stack = list(seeds)
    out[stack] = True
    while stack:
        f = stack.pop()
        for g in nb[indptr[f]:indptr[f + 1]]:
            if inside[g] and not out[g]:
                out[g] = True
                stack.append(g)
    return out


def undo(object=None):
    """Take back the last stroke (of any object)."""
    ensure_object_mode()
    while _undo:
        name, labels, names, colors = _undo.pop()
        try:
            obj = find_object(name)
        except ToolError:
            continue
        if len(labels) == len(obj.data.polygons):  # the mesh was not changed (split, remesh) since
            break
    else:
        raise ToolError("Nothing to undo")
    _save(obj, labels, names, colors)
    _dirty.add(obj.name)
    return state(obj.name, centers=False)


def summary(obj, labels, names, colors):
    counts = np.bincount(labels[labels >= 0], minlength=len(names)) if len(names) else []
    return [{"name": n, "color": colors.get(n, "#cccccc"), "faces": int(counts[i])} for i, n in enumerate(names)]


def state(object=None, centers=True):
    """Every object's painted parts; with centers (rounded face centers per part) for the viewer."""
    out = []
    for obj in mesh_objects():
        if object and obj.name != object:
            continue
        labels, names, colors = load(obj)
        if not names:
            continue
        item = {"object": obj.name, "parts": summary(obj, labels, names, colors), "names": list(names),
                "tris": _tris(obj, labels)}
        if centers:
            c = np.round(_centers(obj), 3)
            item["centers"] = {n: c[labels == i].tolist() for i, n in enumerate(names)}
        out.append(item)
    return {"objects": out, "palette": PALETTE}


def finish(project):
    """One checkpoint for everything painted since the last one."""
    from .blender_ops import checkpoint

    if not _dirty:
        return {"saved": False, "message": "Nothing changed"}
    names = []
    for name in sorted(_dirty):
        try:
            obj = find_object(name)
        except ToolError:
            continue
        names += load(obj)[1]
    _dirty.clear()
    _undo.clear()
    label = "Parts marked: " + ", ".join(dict.fromkeys(names))[:80] if names else "Marks removed"
    meta = checkpoint(project, label, "user", None)
    return {"saved": True, "label": label, "version": meta["id"]}


# ----------------------------------------------------------------- agent tools
def parts_list(object=None):
    """All stored parts (painted by the person, body parts, color areas) with size and box."""
    from .part_regions import part_sets

    out = []
    for obj in mesh_objects():
        if object and obj.name != object:
            continue
        sets = part_sets(obj)
        if not sets:
            continue
        centers = _centers(obj)
        item = {"object": obj.name}
        for method, (labels, names) in sets.items():
            rows = []
            for i, n in enumerate(names):
                sel = labels == i
                if not sel.any():
                    continue
                rows.append({"name": n, "faces": int(sel.sum()), "min": np.round(centers[sel].min(0), 3).tolist(),
                             "max": np.round(centers[sel].max(0), 3).tolist()})
            item[{"user": "painted", "body": "body", "colors": "colors"}[method]] = rows
        out.append(item)
    if not out:
        raise ToolError("No parts yet: the person can paint parts in the viewer (Markieren) or run regions_auto")
    return {"objects": out,
            "note": "painted = named by the person, use these first. Paint them with paint_regions {parts} or "
                    "paint_at; part_split makes a separate object."}


def part_split(object, parts, name=None, cap=False):
    """Separate the faces of the named parts into their own object (keeps materials, UVs, rig weights)."""
    import bpy

    from .blender_ops import op_ctx
    from .part_regions import part_mask

    ensure_object_mode()
    obj = find_object(object)
    mask = part_mask(obj, parts)
    n = len(mask)
    if mask.all():
        raise ToolError("These parts cover the whole object: nothing would stay behind")
    if not mask.any():
        raise ToolError("No faces in these parts")
    me = obj.data
    me.polygons.foreach_set("select", mask)
    me.vertices.foreach_set("select", np.zeros(len(me.vertices), dtype=bool))
    me.edges.foreach_set("select", np.zeros(len(me.edges), dtype=bool))
    before = set(bpy.data.objects)
    with op_ctx():
        for o in bpy.context.view_layer.objects:
            o.select_set(False)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_mode(type="FACE")
        bpy.ops.mesh.separate(type="SELECTED")
        bpy.ops.object.mode_set(mode="OBJECT")
    new = [o for o in bpy.data.objects if o not in before]
    if not new:
        raise ToolError("Separating failed")
    part = new[0]
    part.name = name or f"{obj.name}_{'_'.join(parts)}"[:60]
    part.data.name = part.name
    for i, mat in enumerate(part.data.materials):  # own copies: re-baking the body must not change the part
        if mat is not None:
            copy = mat.copy()
            copy.name = f"{part.name}_{mat.name.split('.')[0].removeprefix(obj.name + '_')}"
            part.data.materials[i] = copy
    capped = []
    if cap:
        for o in (obj, part):
            with op_ctx():
                for x in bpy.context.view_layer.objects:
                    x.select_set(False)
                o.select_set(True)
                bpy.context.view_layer.objects.active = o
                bpy.ops.object.mode_set(mode="EDIT")
                try:
                    bpy.ops.mesh.select_mode(type="EDGE")
                    bpy.ops.mesh.select_all(action="DESELECT")
                    bpy.ops.mesh.select_non_manifold(extend=False, use_wire=False, use_boundary=True,
                                                     use_multi_face=False, use_non_contiguous=False,
                                                     use_verts=False)
                    bpy.ops.mesh.fill_holes(sides=0)
                finally:
                    bpy.ops.object.mode_set(mode="OBJECT")
            capped.append(o.name)
    rig = next((m.object for m in part.modifiers if m.type == "ARMATURE" and m.object), None)
    return {"object": obj.name, "part": part.name, "faces": int(mask.sum()), "left": n - int(mask.sum()),
            "follows_rig": rig.name if rig else None, "capped": capped,
            "note": "The new object keeps materials, UVs and rig weights (it bends with the body). "
                    "file_export {objects: [part]} exports it alone; texture_bake per object."}


def edit_label(old, new=None, color=None, delete=False):
    """Rename, recolor or delete one painted part (layer) on every object."""
    ensure_object_mode()
    new = str(new).strip()[:40] if new else None
    changed = []
    for obj in mesh_objects():
        labels, names, colors = load(obj)
        if old not in names:
            continue
        _undo.append((obj.name, labels.copy(), list(names), dict(colors)))
        i = names.index(old)
        if delete:
            labels[labels == i] = -1
        else:
            if new and new != old:
                if new in names:  # merge into the existing layer of that name
                    labels[labels == i] = names.index(new)
                else:
                    names[i] = new
                    colors[new] = colors.pop(old, None) or PALETTE[i % len(PALETTE)]
            if color:
                colors[new or old] = color
        _save(obj, labels, names, colors)
        _dirty.add(obj.name)
        changed.append(obj.name)
    del _undo[:-40]
    return {"changed": changed, **state(centers=False)}
