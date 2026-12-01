# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Turn a person's mask (a coarse cage of quads lying on the original) into a real mesh: subdivided evenly,
every point laid onto the original along the net's own smooth normal, evened out along the surface.

The result is a separate object ("<mask> Netz" in the collection "Chisel Netze"); the mask itself stays as it
is (it belongs to the person and is read-only for agents). Runs on Blender's main thread.
"""

import math

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

from . import mask_objects

NETS = "Chisel Netze"
FROM_KEY = "chisel_from_mask"
MAX_CUTS = 12
WELD = 5e-5  # m: points of two masks closer than this are the same point (snapped in the viewer)
PART_ATTR = "chisel_net_part"


def _target(mask):
    """the model object the mask lies on (closest visible mesh that is neither a mask nor a generated net)"""
    lo = [min(v[k] for v in mask["verts"]) for k in range(3)]
    hi = [max(v[k] for v in mask["verts"]) for k in range(3)]
    center = Vector([(lo[k] + hi[k]) / 2 for k in range(3)])
    best, dist = None, float("inf")
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH" or mask_objects.is_mask(obj) or FROM_KEY in obj.keys() or not obj.visible_get():
            continue
        ok, loc, _n, _i = obj.closest_point_on_mesh(obj.matrix_world.inverted() @ center)
        if ok:
            d = (obj.matrix_world @ loc - center).length
            if d < dist:
                best, dist = obj, d
    return best


def _bvh(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = ev.to_mesh()
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.transform(obj.matrix_world)
    tree = BVHTree.FromBMesh(bm)
    bm.free()
    ev.to_mesh_clear()
    return tree


def _project(tree, co, normal, reach):
    """lay a point onto the surface along its normal: the nearer hit of the two directions; closest point as
    fallback (closest point alone jumps between the two sides of a hollow)"""
    best = None
    for d in (normal, -normal):
        loc, _n, _i, dist = tree.ray_cast(co, d, reach)
        if loc is not None and (best is None or dist < best[1]):
            best = (loc, dist)
    if best is not None:
        return best[0]
    loc = tree.find_nearest(co)[0]
    return loc if loc is not None else co


def _vertex_normals(bm):
    out = {}
    for v in bm.verts:
        n = Vector()
        for f in v.link_faces:
            n += f.normal
        out[v] = n.normalized() if n.length > 1e-12 else Vector((0, 0, 1))
    return out


def _subdivide(V, faces, target_len, fixed_cuts=None):
    """split every face into a grid. Cuts are chosen per RING (the opposite edges of a quad strip must match),
    from the longest edge of that ring: a coarse bridge gets fine, an already dense tip stays as it is, and
    neighbouring faces still share every point. Triangles and n-gons keep their (now longer) outline."""
    def key(a, b):
        return (a, b) if a < b else (b, a)
    parent = {}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra
    for f in faces:
        for k in range(len(f)):
            e = key(f[k], f[(k + 1) % len(f)])
            parent.setdefault(e, e)
    for f in faces:
        if len(f) == 4:
            union(key(f[0], f[1]), key(f[2], f[3]))
            union(key(f[1], f[2]), key(f[3], f[0]))
    longest = {}
    for e in parent:
        r = find(e)
        longest[r] = max(longest.get(r, 0.0), (V[e[0]] - V[e[1]]).length)
    cuts_of = {}
    for r, ln in longest.items():
        c = fixed_cuts if fixed_cuts is not None else math.ceil(ln / max(target_len, 1e-6) - 1e-6) - 1
        cuts_of[r] = int(max(0, min(MAX_CUTS, c)))
    out = [v.copy() for v in V]
    inner = {}
    for e in parent:
        c = cuts_of[find(e)]
        lo, hi = e
        pts = []
        for i in range(1, c + 1):
            out.append(V[lo].lerp(V[hi], i / (c + 1)))
            pts.append(len(out) - 1)
        inner[e] = pts

    def chain(a, b):
        pts = inner[key(a, b)]
        return [a] + (pts if a < b else pts[::-1]) + [b]
    new_faces = []
    owner = []  # per new face: the cage face it comes from
    for fi, f in enumerate(faces):
        owner += [fi - 1] * (len(new_faces) - len(owner))
        if len(f) != 4:  # triangle / n-gon: its subdivided outline as a ring of quads around a middle point
            poly = []
            for k in range(len(f)):
                poly += chain(f[k], f[(k + 1) % len(f)])[:-1]
            if len(poly) <= 4:
                new_faces.append(poly)
                continue
            out.append(sum((out[i] for i in poly), Vector()) / len(poly))
            mid = len(out) - 1
            n = len(poly)
            for k in range(0, n - 1 - (n % 2), 2):
                new_faces.append([mid, poly[k], poly[k + 1], poly[(k + 2) % n]])
            if n % 2:
                new_faces.append([mid, poly[n - 1], poly[0]])
            continue
        a, b, c, d = f
        bot, right, top, left = chain(a, b), chain(b, c), chain(d, c), chain(a, d)
        nu, nv = len(bot) - 1, len(right) - 1
        grid = [[None] * (nu + 1) for _ in range(nv + 1)]
        for i in range(nu + 1):
            grid[0][i], grid[nv][i] = bot[i], top[i]
        for j in range(nv + 1):
            grid[j][0], grid[j][nu] = left[j], right[j]
        P = out
        for j in range(1, nv):
            for i in range(1, nu):
                u, w = i / nu, j / nv
                q = (P[left[j]] * (1 - u) + P[right[j]] * u + P[bot[i]] * (1 - w) + P[top[i]] * w
                     - P[a] * ((1 - u) * (1 - w)) - P[b] * (u * (1 - w)) - P[d] * ((1 - u) * w) - P[c] * (u * w))
                out.append(q)
                grid[j][i] = len(out) - 1
        for j in range(nv):
            for i in range(nu):
                new_faces.append([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]])
    owner += [len(faces) - 1] * (len(new_faces) - len(owner))
    return out, new_faces, sorted(set(cuts_of.values())), owner


def _joined_cage(masks):
    """the cages of several masks as ONE cage: points of neighbouring masks that lie on the same spot (the viewer
    snaps a point onto the other mask's point) become one point, so their common border is shared. Also returns
    the mask index of every cage face, which masks use each point and the near misses (border points < 3 mm
    from a border point of another mask without being snapped to it)."""
    verts, faces, part, index = [], [], [], {}
    for k, m in enumerate(masks):
        local = []
        for v in m["verts"]:
            key = tuple(round(c / WELD) for c in v)
            if key not in index:
                index[key] = len(verts)
                verts.append(Vector(v))
            local.append(index[key])
        for f in m["faces"]:
            ff = [local[i] for i in f]
            if len(set(ff)) >= 3:
                faces.append(ff)
                part.append(k)
    use = {}  # point -> set of masks
    for f, k in zip(faces, part):
        for i in f:
            use.setdefault(i, set()).add(k)
    edges = {}
    for f in faces:
        for a in range(len(f)):
            e = tuple(sorted((f[a], f[(a + 1) % len(f)])))
            edges[e] = edges.get(e, 0) + 1
    border = {i for e, c in edges.items() if c == 1 for i in e}
    near = 0
    if len(masks) > 1 and verts:
        tree = KDTree(len(verts))
        for i, v in enumerate(verts):
            tree.insert(v, i)
        tree.balance()
        for i in border:
            for _co, j, d in tree.find_range(verts[i], 0.003):
                if j != i and j in border and not (use[i] & use[j]):
                    near += 1
                    break
    return verts, faces, part, use, near


def densify(project, mask_ids, edge_mm=None, cuts=None, smooth=3, name=None):
    """a net from one mask, or ONE net from several (welded along their shared borders)"""
    if isinstance(mask_ids, str):
        mask_ids = [mask_ids]
    mask_ids = list(dict.fromkeys(mask_ids))
    masks = []
    for mid in mask_ids:
        mask = project.mask(mid)
        if mask is None:
            raise ValueError(f"Mask '{mid}' not found (masks_list shows them).")
        if not mask["faces"]:
            raise ValueError(f"Mask '{mask['name']}' has no faces yet.")
        masks.append(mask)
    if not masks:
        raise ValueError("No mask given.")
    targets = {}
    for mask in masks:
        t = _target(mask)
        if t is None:
            raise ValueError(f"No model object under the mask '{mask['name']}' to lay the net onto.")
        targets.setdefault(t.name, []).append(mask["name"])
    if len(targets) > 1:
        raise ValueError(f"The masks lie on different objects {targets}: make one net per object.")
    target = bpy.data.objects[next(iter(targets))]
    tree = _bvh(target)

    cage_v, cage_f, cage_part, cage_use, near = _joined_cage(masks)
    lengths = sorted((cage_v[f[k]] - cage_v[f[(k + 1) % len(f)]]).length for f in cage_f for k in range(len(f)))
    median = lengths[len(lengths) // 2] if lengths else 0.01
    target_len = (edge_mm / 1000.0) if edge_mm else median / 3
    verts, faces, ring_cuts, owner = _subdivide(cage_v, cage_f, target_len, cuts)

    bm = bmesh.new()
    vs = [bm.verts.new(v) for v in verts]
    part_layer = bm.faces.layers.int.new(PART_ATTR)
    for f, o in zip(faces, owner):
        try:
            bf = bm.faces.new([vs[i] for i in f])
        except ValueError:
            continue  # a duplicate face: skip
        bf[part_layer] = cage_part[o]
    bm.verts.ensure_lookup_table()
    bm.normal_update()
    # outward like the surface below (the cage was drawn on it)
    out_dir = 0.0
    for f in bm.faces:
        hit = tree.find_nearest(f.calc_center_median())
        if hit[1] is not None:
            out_dir += f.normal.dot(hit[1])
    if out_dir < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
        bm.normal_update()
    reach = max(median * 0.6, 0.002)

    # lay every point onto the form along the (interpolated) normal of the cage
    vn = _vertex_normals(bm)
    for v in bm.verts:
        v.co = _project(tree, v.co, vn[v], reach)
    # even out along the surface: border and the mask's own corner points stay
    # the outline stays, and so do the borders BETWEEN joined masks (the person's part borders); inner cage
    # points are a guide, not a law
    fixed = {v for v in bm.verts if v.is_boundary or len({f[part_layer] for f in v.link_faces}) > 1}
    for _ in range(int(max(0, smooth))):
        bm.normal_update()
        moves = {}
        for v in bm.verts:
            if v in fixed or not v.link_edges:
                continue
            avg = Vector()
            for e in v.link_edges:
                avg += e.other_vert(v).co
            avg /= len(v.link_edges)
            d = avg - v.co
            n = v.normal
            d -= n * d.dot(n)
            moves[v] = v.co + d * 0.5
        for v, co in moves.items():
            loc = tree.find_nearest(co)[0]
            v.co = loc if loc is not None else co

    # stats
    bm.normal_update()
    quads = sum(1 for f in bm.faces if len(f.verts) == 4)
    edges = [e.calc_length() for e in bm.edges]
    dev = 0.0
    for v in bm.verts:
        loc = tree.find_nearest(v.co)[0]
        if loc is not None:
            dev = max(dev, (loc - v.co).length)
    stats = {"verts": len(bm.verts), "faces": len(bm.faces), "quads": quads, "other_faces": len(bm.faces) - quads,
             "cuts_per_ring": {"min": min(ring_cuts) if ring_cuts else 0, "max": max(ring_cuts) if ring_cuts else 0},
             "edge_mm_mean": round(sum(edges) / len(edges) * 1000, 2) if edges else 0,
             "edge_mm_min": round(min(edges) * 1000, 2) if edges else 0,
             "edge_mm_max": round(max(edges) * 1000, 2) if edges else 0,
             "off_surface_mm_max": round(dev * 1000, 3), "lies_on": target.name}
    if len(masks) > 1:
        shared = sum(1 for s_ in cage_use.values() if len(s_) > 1)
        stats.update(masks=[m["name"] for m in masks], shared_border_points=shared,
                     open_border_edges=sum(1 for e in bm.edges if e.is_boundary))
        if near:
            stats["not_snapped_points"] = near
            stats["note"] = (f"{near} border points lie within 3 mm of another mask without being snapped to it: "
                             f"there the net has a gap. The person can snap them in the viewer (Full Mode).")
        elif not shared:
            stats["note"] = "The masks share no border points: the net consists of separate pieces."

    # the object: replace an earlier net of the same mask(s)
    key = ",".join(sorted(mask_ids))
    name = name or (f"{masks[0]['name']} Netz" if len(masks) == 1 else f"{masks[0]['name']} + {len(masks) - 1} Netz")
    for obj in list(bpy.data.objects):
        if obj.get(FROM_KEY) == key:
            old = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if old.users == 0:
                bpy.data.meshes.remove(old)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    obj = bpy.data.objects.new(name, me)
    obj[FROM_KEY] = key
    obj["chisel_net_masks"] = [m["name"] for m in masks]  # face attribute chisel_net_part = index in this list
    obj["chisel_net_edge_mm"] = round(target_len * 1000, 3)
    obj["chisel_retopo_source"] = target.name  # normal_bake / texture_bake take details and color from here
    coll = bpy.data.collections.get(NETS)
    if coll is None:
        coll = bpy.data.collections.new(NETS)
        bpy.context.scene.collection.children.link(coll)
    coll.objects.link(obj)
    mat = bpy.data.materials.get("Chisel Netz")
    if mat is None:
        mat = bpy.data.materials.new("Chisel Netz")
        mat.diffuse_color = (0.55, 0.62, 0.72, 1.0)
    me.materials.append(mat)
    stats.update(object=obj.name)
    if len(masks) == 1:
        stats["mask"] = masks[0]["name"]
    return stats
