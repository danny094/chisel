# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Bevel modifiers of a mask, like Blender's Bevel modifier with limit method "Weight".

A mask stores its modifiers as ``modifiers: [{type: "bevel", edges: [[a, b], ...], width: m, segments: n,
show: bool, miter_inner: "SHARP" (default) or "ARC"}]``. The cage itself stays sharp. Only the preview, "Netz erzeugen" and "Anwenden" bevel it, all
three with Blender's own ``bmesh.ops.bevel`` on the cage, so they always agree.
"""
from . import mask_smooth

MAX_SEGMENTS = 12
MAX_WIDTH = 0.5  # m
MID = 1e-4  # m: a point this close to X = 0 is its own mirror partner


def checked_modifiers(value, faces):
    """validate the modifier list against the faces; None when empty"""
    if not value:
        return None
    if not isinstance(value, list) or len(value) > 64:
        raise ValueError("modifiers: a list of bevel modifiers")
    edges = {tuple(sorted((f[k], f[(k + 1) % len(f)]))) for f in faces for k in range(len(f))}
    out = []
    for mod in value:
        if not isinstance(mod, dict) or mod.get("type") != "bevel" or mod.keys() - {"type", "edges", "width", "segments", "show", "miter_inner"}:
            raise ValueError("modifiers: only {type: 'bevel', edges, width, segments, show, miter_inner}")
        width, segments = mod.get("width"), mod.get("segments")
        if not isinstance(width, (int, float)) or not 0 < width <= MAX_WIDTH:
            raise ValueError("modifiers: width in metres, above 0 and at most 0.5")
        if type(segments) is not int or not 1 <= segments <= MAX_SEGMENTS:
            raise ValueError("modifiers: segments 1 to 12")
        if mod.get("miter_inner", "SHARP") not in ("SHARP", "ARC"):
            raise ValueError("modifiers: miter_inner must be SHARP or ARC")
        pairs = mod.get("edges")
        if not isinstance(pairs, list) or not pairs:
            raise ValueError("modifiers: every bevel needs edges")
        clean = []
        for pair in pairs:
            if not (isinstance(pair, list) and len(pair) == 2 and all(type(i) is int for i in pair)):
                raise ValueError("modifiers: edges as [a, b] point pairs")
            key = tuple(sorted(pair))
            if key not in edges:
                raise ValueError("modifiers: an edge of a bevel is not in the net")
            if list(key) not in clean:
                clean.append(list(key))
        out.append({"type": "bevel", "edges": clean, "width": round(float(width), 6), "segments": segments,
                    "show": bool(mod.get("show", True))})
        if "miter_inner" in mod:  # Leave legacy records intact.
            out[-1]["miter_inner"] = mod["miter_inner"]
    return out


def _mirror_of(verts, mir_old, orig):
    """partners for the bevelled net: kept points keep theirs, new points find theirs by position"""
    from mathutils.kdtree import KDTree
    new = [i for i, o in enumerate(orig) if o is None and abs(verts[i][0]) >= MID]
    tree = KDTree(max(1, len(new)))
    for i in new:
        tree.insert(verts[i], i)
    tree.balance()
    # a hand-drawn mask is only nearly symmetric: a new point's partner is the new point nearest to its mirror
    # image, if that one in turn picks it (mutual), and not further than a quarter of the distance to the next one
    near = {}
    for i in new:
        found = tree.find_n((-verts[i][0], verts[i][1], verts[i][2]), 2)
        if found and (len(found) < 2 or found[0][2] < 0.25 * found[1][2] or found[0][2] < MID):
            near[i] = found[0][1]
    back = {o: i for i, o in enumerate(orig) if o is not None}
    out = []
    for i, v in enumerate(verts):
        o = orig[i]
        if o is not None:
            out.append(back.get(mir_old[o], i))
        elif i in near and near.get(near[i]) == i:
            out.append(near[i])
        else:
            out.append(i)
    return out


def bevel_cage(mask, only=None, visible=True):
    """the mask's cage with its bevel modifiers applied by Blender.

    only: index of one modifier (Anwenden) instead of all; visible: skip modifiers whose eye is closed.
    Returns verts, faces, mir, rigid, planes, form_rules, cut_verts (all remapped), bevel_faces (the new faces)
    and vmap (old point index -> new index, None when the bevel replaced it).
    widths: per modifier the width Blender really made (clamp_overlap stops at the room the faces leave), None
    for one that was skipped.
    """
    import bmesh

    verts, faces = mask["verts"], mask["faces"]
    mods = mask.get("modifiers") or []
    chosen = [(only, mods[only])] if only is not None else [(k, m) for k, m in enumerate(mods)
                                                              if m.get("show", True) or not visible]
    widths = [None] * len(mods)
    n = len(verts)
    mir_old = mask.get("mir") or list(range(n))
    bm = bmesh.new()
    ci = bm.verts.layers.int.new("chisel_orig")  # original point index + 1; 0 = made by the bevel
    cf = bm.faces.layers.int.new("chisel_orig")  # original face index + 1; 0 = a bevel face
    vs = []
    for i, co in enumerate(verts):
        v = bm.verts.new(co)
        v[ci] = i + 1
        vs.append(v)
    for fi, f in enumerate(faces):
        try:
            bf = bm.faces.new([vs[i] for i in f])
        except ValueError:
            continue
        bf[cf] = fi + 1
    bm.verts.ensure_lookup_table()
    for k, mod in chosen:
        by_orig = {v[ci] - 1: v for v in bm.verts if v[ci]}
        geom = []
        for a, b in mod["edges"]:
            va, vb = by_orig.get(a), by_orig.get(b)
            e = va and vb and bm.edges.get((va, vb))
            if e and len(e.link_faces) == 2:  # a border edge has nothing to bevel against (as in Blender)
                geom.append(e)
        if not geom:
            continue
        lines = [(e.verts[0].co.copy(), e.verts[1].co.copy()) for e in geom]
        # Fresh cage faces and preceding bevels need current geometric normals.
        bm.normal_update()
        # BMesh defaults to zero spread (coincident Arc rails). Use one offset
        # in mesh units, not the operator's fixed 0.1 m on small parts.
        inner = mod.get("miter_inner", "SHARP")
        width = float(mod["width"])
        res = bmesh.ops.bevel(bm, geom=geom, offset=width, offset_type="OFFSET",
                              segments=int(mod["segments"]), profile=0.5, affect="EDGES", clamp_overlap=True,
                              loop_slide=True, miter_outer="SHARP", miter_inner=inner,
                              spread=width if inner == "ARC" else 0.0, vmesh_method="ADJ")
        for v in res["verts"]:  # bmesh copies the layers onto new elements: they are new, not the original
            v[ci] = 0
        widths[k] = _made_width(res["verts"], lines, float(mod["width"]))
        for f in res["faces"]:
            f[cf] = 0
    bm.verts.index_update()
    out_v = [list(v.co) for v in bm.verts]
    orig = [v[ci] - 1 if v[ci] else None for v in bm.verts]
    vmap = [None] * n
    ambiguous_v, ambiguous_f = set(), set()
    for i, o in enumerate(orig):
        if o is not None:
            if vmap[o] is not None:
                ambiguous_v.add(o)
            vmap[o] = i
    out_f, fmap, bevel_faces = [], [None] * len(faces), []
    groups = mask.get("face_groups")
    result_groups = None if groups is None else []
    new_group = max(groups or [0]) + 1
    for f in bm.faces:
        if f[cf]:
            origin = f[cf] - 1
            if fmap[origin] is not None:
                ambiguous_f.add(origin)
            fmap[origin] = len(out_f)
        else:
            bevel_faces.append(len(out_f))
        if result_groups is not None:
            result_groups.append(groups[f[cf] - 1] if f[cf] else new_group)
        out_f.append([v.index for v in f.verts])
    # rigid points: kept points keep their plane; a new point on the border of a fully rigid face takes its plane
    rigid_old = mask.get("rigid")
    rigid = None
    if rigid_old:
        rigid = [rigid_old[o] if o is not None else -1 for o in orig]
        for f in bm.faces:
            if not f[cf]:
                continue
            planes = {rigid_old[i] for i in faces[f[cf] - 1]}
            if len(planes) == 1 and min(planes) >= 0:
                for v in f.verts:
                    if rigid[v.index] < 0:
                        rigid[v.index] = min(planes)
    # form rules and cut points follow the renumbering; the bevel faces keep their shape (free space)
    rules = mask.get("form_rules") or {}
    free = [fmap[i] for i in rules.get("free", ()) if fmap[i] is not None]
    planes_r = [[fmap[i] for i in patch if fmap[i] is not None] for patch in rules.get("planes", ())]
    edges = {tuple(sorted((f[k], f[(k + 1) % len(f)]))) for f in out_f for k in range(len(f))}
    lines = []
    for chain in rules.get("lines", ()):
        new = [vmap[i] for i in chain]
        if None not in new and all(tuple(sorted(p)) in edges for p in zip(new, new[1:])):
            lines.append(new)
    form_rules = {"free": sorted(set(free) | set(bevel_faces)), "planes": [p for p in planes_r if p], "lines": lines}
    if not any(form_rules.values()):
        form_rules = None
    cut = sorted(vmap[i] for i in mask.get("cut_verts", ()) if vmap[i] is not None)
    mir = _mirror_of(out_v, mir_old, orig) if mask.get("mirror") else list(range(len(out_v)))
    bm.free()
    return {"verts": out_v, "faces": out_f, "mir": mir, "rigid": rigid, "planes": mask.get("planes") if rigid else None,
            "form_rules": form_rules, "cut_verts": cut, "bevel_faces": bevel_faces, "vmap": vmap, "fmap": fmap,
            "ambiguous_v": sorted(ambiguous_v), "ambiguous_f": sorted(ambiguous_f), "widths": widths,
            "face_groups": result_groups}


def collapsed_faces(mask, result):
    """New zero-area polygons on the coordinate grid already rounded by _check_net."""
    grid = [tuple(round(c * 100000) for c in point) for point in result["verts"]]
    collapsed = []
    for index, face in enumerate(result["faces"]):
        # Twice the oriented area vector, in exact integer grid units.
        nx = ny = nz = 0
        x, y, z = grid[face[-1]]
        for vertex in face:
            a, b, c = grid[vertex]
            nx += (y - b) * (z + c)
            ny += (z - c) * (x + a)
            nz += (x - a) * (y + b)
            x, y, z = a, b, c
        if not (nx or ny or nz):
            collapsed.append(index)
    if not collapsed:
        return []
    # Retained side walls can collapse too. Exempt an existing defect only
    # when both the source polygon and its original positions survived.
    originals = {target: source for source, target in enumerate(result["fmap"]) if target is not None}
    ambiguous = set(result["ambiguous_f"])
    invalid = []
    for index in collapsed:
        source = originals.get(index)
        if source is not None and source not in ambiguous:
            before = mask["faces"][source]
            mapped = [result["vmap"][v] for v in before]
            after = result["faces"][index]
            if len(mapped) == len(after) and mapped[0] in after:
                start = after.index(mapped[0])
                cycle = after[start:] + after[:start]
                same_loop = mapped == cycle or mapped == [cycle[0], *reversed(cycle[1:])]
                if same_loop and all(mask["verts"][v] == result["verts"][w] for v, w in zip(before, mapped)):
                    continue
        invalid.append(index)
    return invalid


def _made_width(new_verts, lines, asked):
    """the offset Blender really made: the farthest new point from the line of its nearest bevelled edge (an OFFSET bevel puts
    its outer rows exactly at the width, unless clamp_overlap stopped it earlier)"""
    import numpy as np
    if not new_verts:
        return 0.0
    P = np.array([v.co[:] for v in new_verts])[:, None, :]  # (points, 1, 3)
    A = np.array([a[:] for a, _b in lines])[None]  # (1, edges, 3)
    D = np.array([b[:] for _a, b in lines])[None] - A
    u = ((P - A) * D).sum(2) / np.maximum((D * D).sum(2), 1e-30)
    seg = np.linalg.norm(P - (A + np.clip(u, 0.0, 1.0)[..., None] * D), axis=2)
    line = np.linalg.norm(P - (A + u[..., None] * D), axis=2)  # square to the edge: a slid end point counts too
    far = float(line[np.arange(len(line)), seg.argmin(1)].max())
    return min(far, asked)


def with_modifiers(mask):
    """the mask as "Netz erzeugen" sees it: visible bevels applied, the rest unchanged"""
    if not any(m.get("show", True) for m in mask.get("modifiers") or []):
        return mask
    r = bevel_cage(mask)
    out = dict(mask)
    for k in ("verts", "faces", "mir", "cut_verts"):
        out[k] = r[k]
    if r["face_groups"] is not None:
        out["face_groups"] = r["face_groups"]
    out["form_rules"] = r["form_rules"]
    out["smooth"] = mask_smooth.renumbered(mask.get("smooth"), r["vmap"])
    out.pop("rigid", None)
    out.pop("planes", None)
    if r["rigid"]:
        out["rigid"], out["planes"] = r["rigid"], r["planes"]
    out.pop("modifiers", None)
    return out
