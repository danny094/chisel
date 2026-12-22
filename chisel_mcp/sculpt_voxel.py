# SPDX-License-Identifier: AGPL-3.0-or-later
"""Native voxel rebuild for closed Edit/Join meshes, on a disposable object only."""
from uuid import uuid4

import bpy
import bmesh
from mathutils.bvhtree import BVHTree

from . import sculpt_handoff as hand, sculpt_region_mesh as region
from .ops.base import ToolError, op_ctx

DATA = "Voxel remesh cannot preserve these groups, materials or shading. Mesh unchanged."
SHELL = "Voxel remesh would mix separate surfaces. Reduce the voxel size."
CLOSED = "Voxel remesh needs closed, consistently oriented solids without loose geometry."


def _shells(mesh):
    """Map faces to connected components. Vertex-only contact is not a weld."""
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        if not bm.faces or any(not v.is_manifold or not v.link_faces for v in bm.verts) or any(
                not e.is_contiguous for e in bm.edges):
            raise ToolError(CLOSED)
        todo = set(bm.faces)
        ids = [-1] * len(bm.faces)
        while todo:
            first = todo.pop()
            queue = [first]
            while queue:
                face = queue.pop()
                ids[face.index] = first.index
                for edge in face.edges:
                    for other in edge.link_faces:
                        if other in todo:
                            todo.remove(other)
                            queue.append(other)
        return ids
    finally:
        bm.free()


def _unions(mesh, shells, pitch):
    # Only genuinely intersecting shells may share an output component.
    # Touching or near-coincident surfaces alone do not establish overlap.
    coords = [v.co.copy() for v in mesh.vertices]
    triangles = [(tuple(t.vertices), shells[t.polygon_index], t.normal.copy()) for t in mesh.loop_triangles]
    tree = BVHTree.FromPolygons(coords, [t[0] for t in triangles], all_triangles=True)
    parent = {s: s for s in shells}
    def root(s):
        while parent[s] != s:
            parent[s] = parent[parent[s]]
            s = parent[s]
        return s

    def straddles(a, b):
        ds = [(coords[i] - coords[b[0][0]]).dot(b[2]) for i in a[0]]
        tol = pitch * 1e-5
        return min(ds) < -tol and max(ds) > tol

    for i, j in tree.overlap(tree):
        if i >= j:
            continue
        a, b = triangles[i], triangles[j]
        if a[1] == b[1]:
            if set(a[0]).isdisjoint(b[0]):
                raise ToolError(CLOSED)
        elif straddles(a, b) and straddles(b, a):
            parent[root(a[1])] = root(b[1])
    return [root(s) for s in shells]


def _labels(me):
    return [(g, f.material_index, f.use_smooth) for g, f in zip(hand.groups(me), me.polygons)]


def _verify(me, source, marker, shells, unions, pitch):
    # Blender reprojects a source polygon ID alongside Chisel's FACE attributes.
    # Validate each association, not just the set of IDs present in the result.
    layer = me.attributes.get(marker)
    if not layer or layer.domain != 'FACE' or layer.data_type != 'INT':
        raise ToolError(DATA)
    old, new = _labels(source), _labels(me)
    component = _shells(me)
    forward, reverse = {}, {}
    used = set()
    for f, sid in zip(me.polygons, layer.data):
        i = sid.value - 1
        if not 0 <= i < len(old) or new[f.index] != old[i]:
            raise ToolError(DATA)
        face = source.polygons[i]
        if face.normal.dot(f.normal) <= 0 or abs((f.center - face.center).dot(face.normal)) > 2*pitch:
            raise ToolError(SHELL)
        a, b = unions[i], component[f.index]
        if forward.setdefault(a,b) != b or reverse.setdefault(b,a) != a:
            raise ToolError(SHELL)
        used.add((shells[i], old[i]))
    if used != set(zip(shells, old)):
        raise ToolError(DATA)
    me.attributes.remove(layer)
    try:
        region.validate_surface(me)
    except ToolError as error:
        raise ToolError(SHELL) from error


def candidate(source, pitch, details, shared_limit):
    if not hasattr(source, "use_remesh_preserve_attributes"):
        raise ToolError("Voxel remesh requires Blender Preserve Attributes.")
    shells = _shells(source)
    unions = _unions(source, shells, pitch)
    me = source.copy()
    view = bpy.context.view_layer
    previous = view.objects.active
    tmp = None
    success = False
    try:
        tmp = bpy.data.objects.new("Chisel voxel candidate", me)
        bpy.context.scene.collection.objects.link(tmp)
        marker = "source_" + uuid4().hex
        ids = me.attributes.new(marker, 'INT', 'FACE')
        ids.data.foreach_set("value", list(range(1, len(ids.data)+1)))
        me.remesh_voxel_size = pitch
        me.remesh_voxel_adaptivity = 0
        me.use_remesh_fix_poles = False
        me.use_remesh_preserve_volume = details
        me.use_remesh_preserve_attributes = True
        view.objects.active = tmp
        view.update()
        with op_ctx(), bpy.context.temp_override(active_object=tmp, object=tmp,
                selected_objects=[tmp], selected_editable_objects=[tmp]):
            if bpy.ops.object.voxel_remesh() != {'FINISHED'} or tmp.data != me:
                raise ToolError(DATA)
        if shared_limit and len(me.vertices) > shared_limit:
            raise ToolError(hand.LIMIT)
        if len(me.loop_triangles) > region.MAX_FACES:
            raise ToolError(region.LIMIT)
        if list(me.materials) != list(source.materials):
            raise ToolError(DATA)
        _verify(me, source, marker, shells, unions, pitch)
        for key in ("remesh_voxel_size", "remesh_voxel_adaptivity", "use_remesh_fix_poles",
                    "use_remesh_preserve_volume", "use_remesh_preserve_attributes"):
            setattr(me, key, getattr(source, key))
        success = True
        return me
    finally:
        if tmp is not None:
            bpy.data.objects.remove(tmp, do_unlink=True)
        view.objects.active = previous
        if not success and not me.users:
            bpy.data.meshes.remove(me)



def stage_checkpoint(checkpoint):
    """Reserve and render privately. Publish only a complete, validated version."""
    from copy import copy, deepcopy
    from pathlib import Path
    from tempfile import TemporaryDirectory
    from .project import EventHub

    def save(project, label, *, author, tool):
        with project._lock, TemporaryDirectory(dir=project.root, prefix=".voxel-") as root:
            stage = copy(project)
            stage.state = deepcopy(project.state)
            stage.versions_dir = Path(root)
            stage.state_file = Path(root) / "state.json"
            stage.events = EventHub()
            meta = checkpoint(stage, label, author=author, tool="viewer_voxel")
            private = stage.versions_dir / meta["id"]
            final = project.versions_dir / meta["id"]
            if final.exists():
                raise ToolError("Voxel version already exists. Reopen the project.")
            private.rename(final)
            previous = project.state
            try:
                project.state = stage.state
                project._save()
            except Exception:
                project.state = previous
                final.rename(private)
                raise
            project.saved_fp = stage.saved_fp
            project.events.publish("version", meta)
            return meta
    return save
