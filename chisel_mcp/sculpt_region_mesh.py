# SPDX-License-Identifier: AGPL-3.0-or-later
"""Constrained variant of the regional kernel, on a disposable mesh only."""
import base64
import hashlib
import uuid
from collections import Counter
import bmesh
import numpy as np
from mathutils.bvhtree import BVHTree

from . import remesh, sculpt_masks, sculpting
from .ops.base import ToolError

SEAM = "Cannot join the protected boundary safely."
DATA = "Cannot preserve the mesh data safely."
FULL = "No free faces."
NO_CHANGE = "No safe change at this resolution."
LIMIT = "Protected preview too large. Reduce the resolution."
# Bound the interactive preview (including the BVH self-test).
MAX_FACES = 240000


def array(attr):
    field = {'FLOAT_VECTOR': ('vector', 3, np.float32), 'FLOAT2': ('vector', 2, np.float32),
             'FLOAT_COLOR': ('color', 4, np.float32), 'BYTE_COLOR': ('color_srgb', 4, np.float32),
             'FLOAT': ('value', 1, np.float32), 'BOOLEAN': ('value', 1, np.bool_),
             'INT': ('value', 1, np.int32)}.get(attr.data_type)
    if not field:
        raise ToolError(DATA)
    key, width, dtype = field
    values = np.empty(len(attr.data) * width, dtype)
    attr.data.foreach_get(key, values)
    return values.reshape(-1, width)


def fingerprint(me):
    h = hashlib.sha256(sculpt_masks.topology(me).encode())
    for a in sorted(me.attributes, key=lambda x:x.name):
        h.update(repr((a.name, a.domain, a.data_type)).encode())
        if a.name not in (".edge_verts", ".corner_vert", ".corner_edge"):
            h.update(array(a))
    return h.hexdigest()


def weights(part, n):
    for row in part["masks"] if part else ():
        raw = base64.b64decode(row["weights"], validate=True)
        if len(raw) != n or max(raw, default=0) > 100:
            raise ToolError(DATA)
        yield row, raw


def swap_weights(part, fields):
    for row, raw in zip(part["masks"] if part else (), fields, strict=True):
        if not any(raw):
            raise ToolError(DATA)
        row["weights"] = base64.b64encode(raw).decode('ascii')


def validate_surface(me):
    from .wire_edges import read
    if read(me):
        raise ToolError(SEAM)
    if len(me.polygons) > MAX_FACES or len(me.loop_triangles) > MAX_FACES:
        raise ToolError(LIMIT)
    xyz, tri = sculpting.mesh_surface_arrays(me)
    tri = tri.reshape(-1, 3)
    xyz = xyz.reshape(-1, 3)
    if len(tri) > MAX_FACES:
        raise ToolError(LIMIT)
    if not len(tri) or not np.isfinite(xyz).all() or len(np.unique(xyz, axis=0)) != len(xyz):
        raise ToolError(SEAM)
    a, b, c = xyz[tri].transpose(1, 0, 2)
    area = np.linalg.norm(np.cross(b-a, c-a), axis=1)
    if (area <= np.max(np.ptp(xyz, axis=0))**2 * 1.e-13).any():
        raise ToolError(SEAM)
    tree = BVHTree.FromPolygons(xyz.tolist(), tri.tolist(), all_triangles=True)
    for i, j in tree.overlap(tree):
        if i < j and set(tri[i]).isdisjoint(tri[j]):
            raise ToolError(SEAM)
    return xyz, tri


def signature(bm):
    if any(not v.is_manifold for v in bm.verts) or any(
            not (e.is_boundary or e.is_contiguous) for e in bm.edges):
        raise ToolError(SEAM)
    boundary = {frozenset(tuple(v.co) for v in e.verts) for e in bm.edges if e.is_boundary}
    remaining = set(bm.verts)
    components = 0
    while remaining:
        stack = [remaining.pop()]
        components += 1
        while stack:
            v = stack.pop()
            for e in v.link_edges:
                u = e.other_vert(v)
                if u in remaining:
                    remaining.remove(u)
                    stack.append(u)
    return components, len(bm.verts)-len(bm.edges)+len(bm.faces), boundary


def footprint(me, pinned, part=None):
    # Match exact vertex coordinates (duplicate positions were refused), then
    # directed polygon cycles, edge endpoints and corner ownership, not array order.
    pos = [tuple(v.co) for v in me.vertices]
    keys = {'FACE': {}, 'CORNER': {}, 'POINT': {}, 'EDGE': {}}
    flags = []
    rim = Counter()
    for f in me.polygons:
        hit = any(pinned[i] for i in f.vertices)
        flags.append(hit)
        if not hit:
            continue
        loop = tuple(pos[i] for i in f.vertices)
        k = loop.index(min(loop))
        key = loop[k:] + loop[:k]
        if key in keys["FACE"]:
            raise ToolError(SEAM)
        keys["FACE"][key] = f.index
        for i in f.loop_indices:
            corner = me.loops[i]
            v = pos[corner.vertex_index]
            keys["POINT"][v] = corner.vertex_index
            keys["CORNER"][(key, v)] = i
            e = tuple(sorted(pos[j] for j in me.edges[corner.edge_index].vertices))
            keys["EDGE"][e] = corner.edge_index
            rim[e] += 1
    h = hashlib.sha256()
    order = {}
    for domain, mapped in keys.items():
        ordered = sorted(mapped)
        h.update(repr(ordered).encode())
        order[domain] = [mapped[k] for k in ordered]
    for attr in sorted(me.attributes, key=lambda a:a.name):
        if attr.name in ('.corner_vert','.corner_edge','.edge_verts'):
            continue
        h.update(repr((attr.name,attr.data_type,attr.domain)).encode())
        h.update(array(attr)[order[attr.domain]].tobytes())
    for row, raw in weights(part, len(me.vertices)):
        h.update(bytes(raw[i] for i in order["POINT"]))
    return h.digest(), flags, rim


def normal(a, b, c):
    return (b-a).cross(c-a)


class Fixed:
    """Pin every corner of every touched face. Edge operations have local parents."""
    def __init__(self, bm, flags, part):
        self.channels = []
        self.ids = None
        self.groups = bm.faces.layers.int.get("chisel_face_group")
        self.lock = bm.verts.layers.float.new("guard_" + uuid.uuid4().hex)
        self.face = bm.faces.layers.int.new("guard_" + uuid.uuid4().hex)
        for row, raw in weights(part, len(bm.verts)):
            layer = bm.verts.layers.float.new("mask_" + uuid.uuid4().hex)
            self.channels.append(layer)
            for v in bm.verts:
                v[layer] = raw[v.index]
        for f in bm.faces:
            f[self.face] = int(flags[f.index])
        self.rim = []
        for e in bm.edges:
            if len(e.link_faces)==2 and e.link_faces[0][self.face] != e.link_faces[1][self.face]:
                self.rim.append(e)
        degree = Counter(v for e in self.rim for v in e.verts)
        if any(n != 2 for n in degree.values()):
            raise ToolError(SEAM)
        for v in bm.verts:
            v[self.lock] = float(not v.is_boundary and not any(f[self.face] for f in v.link_faces))

    def can_split(self, bm, edge):
        if len(bm.faces) + 2 > MAX_FACES:
            raise ToolError(LIMIT)
        return all(not f[self.face] for f in edge.link_faces)

    def track(self, bm):
        # Transient provenance for selections. Split and collapsed vertices
        # never inherit the identity of either source, even at equal positions.
        self.ids = bm.verts.layers.int.new("edit_" + uuid.uuid4().hex)
        for v in bm.verts:
            v[self.ids] = v.index + 1

    def same_group(self, faces):
        return len({(f.material_index, f[self.groups] if self.groups else None) for f in faces}) <= 1

    def midpoint(self, a, b, v):
        if self.ids:
            v[self.ids] = 0
        v[self.lock] = 1
        for field in self.channels:
            v[field] = (a[field]+b[field])*.5

    def prepare_collapse(self, edge, mid):
        a, b = edge.verts
        if self.ids and not self.same_group((*a.link_faces,*b.link_faces)):
            return False
        for v in (a,b):
            for f in v.link_faces:
                if edge in f.edges:
                    continue
                if len(f.verts)!=3:
                    return False
                xyz = [p.co for p in f.verts]
                moved = [mid if p==v else p.co for p in f.verts]
                if normal(*xyz).dot(normal(*moved)) <= 0:
                    return False
        if self.ids:
            a[self.ids] = b[self.ids] = 0
        for field in self.channels:
            a[field] = b[field] = (a[field]+b[field])*.5
        return True

    def can_flip(self, e, c, d):
        if self.ids and not self.same_group(e.link_faces):
            return False
        if not c[self.lock] or not d[self.lock]:
            return False
        a,b = e.verts
        return normal(c.co,d.co,a.co).dot(normal(c.co,d.co,b.co)) < 0

    def finish(self, bm, part):
        for edge in self.rim:
            if not edge.is_valid or not edge.is_contiguous or sum(f[self.face] for f in edge.link_faces)!=1:
                raise ToolError(SEAM)
        seam = [tuple(v.co) for e in self.rim for v in e.verts]
        raw = [bytes(round(v[layer]) for v in bm.verts) for layer in self.channels]
        swap_weights(part,raw)
        for field in reversed(self.channels):
            bm.verts.layers.float.remove(field)
        bm.faces.layers.int.remove(self.face)
        bm.verts.layers.float.remove(self.lock)
        return np.asarray(seam,np.float32)


def protected(me,part):
    native = sculpting._native_mask(me)
    field = sculpt_masks._combined(part,len(me.vertices))
    bits = np.zeros(len(me.vertices),np.bool_) if native is None else native>0
    if field is not None:
        bits |= field>0
    return bits


def finish_mesh(bm, me):
    # BMesh materialises missing UV-selection layers. Only discard those it
    # created itself; pre-existing corner data stays in the digest.
    existing = set(me.attributes.keys())
    bm.to_mesh(me)
    for name in ('.uv_select_vert', '.uv_select_edge', '.uv_select_face'):
        if name not in existing and name in me.attributes:
            me.attributes.remove(me.attributes[name])
    me.update()


def scope(body, part):
    if "localMask" not in body:
        if "releaseOnce" in body:
            raise ToolError(DATA)
        return None
    mid = body["localMask"]
    if not mid or not part or part["active"] != mid:
        raise ToolError("Select a saved mask.")
    row = next((m for m in part["masks"] if m["id"] == mid), None)
    if not row or body.get("releaseOnce") is not bool(row["enabled"]):
        raise ToolError("Mask release required.")
    return mid, row["enabled"]


def local_exterior(me, part, mid):
    """A hard patch consists of complete faces. Never threshold a soft brush."""
    data = list(weights(part, len(me.vertices)))
    raw = next(w for row, w in data if row["id"] == mid)
    if not set(raw) <= {0, 100}:
        raise ToolError("Soft mask boundary.")
    inside = np.frombuffer(raw, dtype=np.uint8) == 100
    if not inside.any() or inside.all():
        raise ToolError(SEAM)
    native = sculpting._native_mask(me)
    if native is not None and native[inside].any():
        raise ToolError("Another protection overlaps.")
    for row, field in data:
        if row["id"] == mid:
            continue
        values = np.frombuffer(field, dtype=np.uint8)[inside]
        if row["enabled"] and values.any():
            raise ToolError("Another protection overlaps.")
        if values.min() != values.max():
            raise ToolError("Cannot transfer saved mask: " + row["name"])
    return ~inside


def check_patch(bm, fixed, pins):
    # One bounded connected patch. No isolated selected dots, holes or
    # unanchored second sheets. Fixed already checks degree two at the rim.
    free = {f for f in bm.faces if not f[fixed.face]}
    if not fixed.rim or not free or any(e.is_boundary for f in free for e in f.edges):
        raise ToolError(SEAM)
    if any(not pins[v.index] and not any(f in free for f in v.link_faces) for v in bm.verts):
        raise ToolError(SEAM)
    stack = [free.pop()]
    while stack:
        for e in stack.pop().edges:
            for f in e.link_faces:
                if f in free:
                    free.remove(f)
                    stack.append(f)
    if free:
        raise ToolError(SEAM)
    ring = set(fixed.rim)
    stack = [ring.pop()]
    while stack:
        for v in stack.pop().verts:
            for e in v.link_edges:
                if e in ring:
                    ring.remove(e)
                    stack.append(e)
    if ring:
        raise ToolError(SEAM)


def rebuild(me, part, resolution, local=None, origins=None):
    if me.has_custom_normals or any(v.groups for v in me.vertices):
        raise ToolError(DATA)
    if local and (len(me.polygons) > MAX_FACES or len(me.loop_triangles) > MAX_FACES):
        raise ToolError("Source exceeds 240000 triangles.")
    xyz, _ = validate_surface(me)
    pins = local_exterior(me, part, local) if local else protected(me, part)
    if not pins.any():
        raise ToolError(DATA)
    saved, flags, _ = footprint(me,pins,part)
    if local and all(flags):
        raise ToolError(SEAM)
    if all(flags):
        raise ToolError(FULL)
    pitch = float(np.ptp(xyz,axis=0).max()) / resolution
    bm = bmesh.new()
    try:
        bm.from_mesh(me)
        original = signature(bm)
        fixed = Fixed(bm,flags,part)
        if origins is not None:
            fixed.track(bm)
        if local:
            check_patch(bm, fixed, pins)
        quads = [f for f in bm.faces if not f[fixed.face] and len(f.verts)>3]
        if quads:
            bmesh.ops.triangulate(bm,faces=quads)
        stats = dict(splits=0,collapses=0,flips=0)
        remesh._process(bm,fixed.lock,pitch,3,0,stats,fixed=fixed)
        if not quads and not any(stats.values()):
            raise ToolError(NO_CHANGE)
        if signature(bm)!=original:
            raise ToolError(SEAM)
        if origins is not None:
            origins.extend(v[fixed.ids]-1 for v in bm.verts)
            bm.verts.layers.int.remove(fixed.ids)
        seam = fixed.finish(bm,part)
        bm.normal_update()
        finish_mesh(bm, me)
    finally:
        bm.free()
    xyz, tri = validate_surface(me)
    pins = local_exterior(me, part, local) if local else protected(me,part)
    digest, current, _ = footprint(me,pins,part)
    if saved != digest:
        raise ToolError(DATA)
    return dict(seam=seam, flags=np.asarray(current,dtype=np.uint8)[[t.polygon_index for t in me.loop_triangles]], fixed=sum(current), **stats)
