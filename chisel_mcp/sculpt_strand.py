# SPDX-License-Identifier: AGPL-3.0-or-later
"""Sculpt strand V1: a projected Bézier tree and its separate closed mesh."""

import json
from uuid import uuid4

import bmesh
import bpy
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

from .ops.base import ensure_object_mode
from .ops.owner import require_scene
from .ops.versions import checkpoint
from .sculpting import surface_arrays, surface_key, target
from .strand_attachment import transport
from .strand_history import recover
from .strand_mesher import FLAT_FACTOR, iso_mesh
from .strand_features import mirror_plane, profile, reflected_samples
from .strand_presets import PRESETS, geometry as preset_geometry
from .strand_rebind import verify_remesh

GRAPH = "chisel_strand_graph"
BINDING = "chisel_strand_binding"
SOURCE = "chisel_strand_source"
STRAND_ID = "chisel_strand_id"


def surface(name, project=None, *, verified=None):
    obj = verified if verified is not None else target(name, project)
    if any(m.show_viewport for m in obj.modifiers):
        raise ValueError("Strang unterstützt auf dem Basisobjekt keine aktiven Ansichts-Modifier.")
    pos, triangles, transform = surface_arrays(obj)
    verts = pos.reshape(-1, 3)
    if not len(verts) or not len(triangles) or not np.isfinite(verts).all():
        raise ValueError("Ungültige Oberfläche für den Strang.")
    key = surface_key(pos,triangles,transform)
    scale = float(np.linalg.norm(np.ptp(verts, axis=0))) / 2
    if scale <= 1e-6:
        raise ValueError("Ungültige Oberfläche für den Strang.")
    return obj, key, scale, verts, triangles.reshape(-1, 3)


def meshes():
    """Every strand mesh in the scene: results of their base objects, never parts to sculpt."""
    return dict(meshes=sorted(o.name for o in bpy.context.scene.objects if o.type == "MESH" and o.get(GRAPH)))


TARGET = 'chisel_strand_target'

def owner(out, original=None):
    key = out.get(TARGET)
    if not key:
        # Legacy records predate stable IDs. A name alone is never a binding.
        old = bpy.context.scene.objects.get(out.get(SOURCE) or '')
        if old and old.type == 'MESH' and not old.get(GRAPH):
            if original and original[0] == old and original[1] == out.get(BINDING):
                return old
            if surface_key(*surface_arrays(old)) == out.get(BINDING):
                return old
        return None
    found = [o for o in bpy.context.scene.objects if o.get('chisel_sculpt_uuid') == key]
    return found[0] if len(found)==1 else None

def _outputs(name, original=None):
    return sorted((o for o in bpy.context.scene.objects
                   if o.type == "MESH" and o.get(GRAPH) and (
                       (not name and o.get(PLANE)) or
                       (name and (base := owner(o, original)) and base.name == name))),
                  key=lambda o: o.name.casefold())


def _id(out):
    # A legacy strand remains usable immediately, with no writes during listing.
    return out.get(STRAND_ID) or f"legacy:{out.name}"


def _listing(outputs):
    return [dict(id=_id(out),name=out.name) for out in outputs]


def _select(outputs, strand):
    matches = [o for o in outputs if _id(o) == strand]
    if len(matches) != 1:
        raise ValueError("Der gewählte Strang ist nicht eindeutig vorhanden. Öffne Strang erneut.")
    return matches[0]


def _new_name(source, outputs):
    index = len(outputs)+1
    while (name := f"Strang {index} · {source}") in bpy.data.objects:
        index += 1
    return name


def _opened(project, current, out):
    """(graph, valid, recovered) of one saved strand on the surface as it is now."""
    if out.get(BINDING) == current[1]:
        return json.loads(out[GRAPH]),True,False
    graph = recovery_preview(project,current,out)
    return (graph,True,True) if graph is not None else (json.loads(out[GRAPH]),False,False)


PLANE = "chisel_free_plane"


def work_surface(project, name, strand, size):
    if name:
        return surface(name, project)
    # Camera-independent vertical plane through project zero. No guide mesh in Blender.
    if strand and strand != "new":
        size = _select(_outputs(""), strand)[PLANE]
    scale = float(size)
    if not 1.e-6 < scale < 1.e6:
        raise ValueError("Invalid work plane size")
    r = 4 * scale
    return (None, f"XZ:{scale.hex()}", scale,
            np.array([[-r,-r,0],[r,-r,0],[r,r,0],[-r,r,0]]),
            np.array([[0,1,2],[0,2,3]]))


def state(project, name, strand=None, size=None):
    require_scene(project)
    current = work_surface(project,name,strand,size)
    obj,key,scale,_,_ = current
    outputs = _outputs(name)
    out = opened = None
    if strand is None:
        # The first strand that still fits; a stale one never blocks starting a new strand.
        for candidate in outputs:
            result = _opened(project,current,candidate)
            if result[1]:
                out,opened = candidate,result
                break
    elif strand != "new":
        out = _select(outputs,strand)
        opened = _opened(project,current,out)
    graph,valid,recovered = opened or (None,True,False)
    return dict(graph=graph,mesh=out.name if out else None,valid=valid,recovered=recovered,
                stale=strand is None and bool(outputs) and out is None,
                binding=key,scale=scale,free=obj is None,uid=obj.session_uid if obj else None,version=project.state.get("active"),
                strand=_id(out) if out else None,strands=_listing(outputs))


def recovery_preview(project,current,out):
    """The saved strand on the current surface, unsaved: only from a verified brush history."""
    try:
        graph = recover(project,current,out[GRAPH],out.get(BINDING),_cast)
        if graph is not None:
            _,_,scale,pos,tris = current
            _samples(graph,scale,pos,tris)
            return graph
    except (OSError,RuntimeError,ValueError,np.linalg.LinAlgError):
        pass
    return None


def _graph(data, scale):
    if not isinstance(data, dict):
        raise ValueError("Ungültiger Strang.")
    p, edges = data.get("nodes"), data.get("edges")
    if not isinstance(p, list) or not isinstance(edges, list) or not 2 <= len(p) <= 13 or len(edges) != len(p) - 1:
        raise ValueError("Der Strang braucht 2 bis 13 verbundene Punkte.")
    if not all(isinstance(n, list) and len(n) == 4 for n in p):
        raise ValueError("Ungültiger Strang.")
    nodes = np.asarray(p, dtype=float)
    n = np.asarray(data.get("normal"), dtype=float)
    if n.shape != (3,) or not np.isfinite(n).all() or abs(np.linalg.norm(n) - 1) > 0.001:
        raise ValueError("Ungültige Strangrichtung.")
    if not np.isfinite(nodes).all() or np.any(nodes[:, 3] < scale * 0.007) or np.any(nodes[:, 3] > scale * 0.15):
        raise ValueError("Strangradius außerhalb des Bereichs.")
    done = {0}
    remaining = list(edges)
    while remaining:
        count = len(remaining)
        for edge in remaining[:]:
            if not isinstance(edge, list) or len(edge) != 4:
                raise ValueError("Ungültiger Strang.")
            a, b, h1, h2 = edge
            if type(a) is not int or type(b) is not int or not 0 <= a < len(p) or not 0 <= b < len(p):
                raise ValueError("Ungültiger Strang.")
            handles = np.asarray([h1, h2], dtype=float)
            if handles.shape != (2, 3) or not np.isfinite(handles).all():
                raise ValueError("Ungültige Béziergriffe.")
            if np.max(np.linalg.norm(handles - nodes[a, :3], axis=1)) > 4 * scale:
                raise ValueError("Ungültige Béziergriffe.")
            if (a in done) != (b in done):
                done.update((a,b))
                remaining.remove(edge)
        if len(remaining) == count:
            raise ValueError("Der Strang muss ein zusammenhängender Baum sein.")
    return nodes, edges, n


def _samples(graph,scale,verts,triangles):
    return np.concatenate(_strand_curves(graph,scale,verts,triangles))


def _strand_curves(graph, scale, verts, triangles):
    nodes, edges, normal = _graph(graph, scale)
    tree = BVHTree.FromPolygons(verts.tolist(), triangles.tolist(), all_triangles=True)
    direction = Vector(normal)
    kind = profile(graph)
    repeated = kind in PRESETS
    normals = kind == "flat" or repeated
    output = []
    for a, b, h1, h2 in edges:
        p = np.array([nodes[a, :3], h1, h2, nodes[b, :3]])
        length = np.linalg.norm(np.diff(p, axis=0), axis=1).sum()
        if length > 4 * scale:
            raise ValueError("Dieser Strang ist für V1 zu lang.")
        count = max(16,int(length/(scale*0.0035))+1)
        t = np.linspace(0,1,min(128,count) if repeated else count)[:,None]
        s = 1 - t
        points = s**3*p[0] + 3*s*s*t*p[1] + 3*s*t*t*p[2] + t**3*p[3]
        r = (s*nodes[a, 3] + t*nodes[b, 3]).ravel()
        samples = []
        for raw, radius in zip(points, r):
            loc, _, face_normal = _cast(tree,raw,direction,scale,with_normal=True)
            samples.append((*loc,radius,*face_normal) if normals else (*loc,radius))
        output.append(np.array(samples))
    return output


def _cast(tree,raw,direction,scale,with_normal=False):
    reach, epsilon = scale*0.24, scale*0.00001
    loc, normal, index, distance = tree.ray_cast(Vector(raw)+reach*direction,-direction,2*reach)
    if loc is None or normal.dot(direction) < 0.3:
        raise ValueError("Strang verlässt die eindeutige Oberfläche.")
    second = tree.ray_cast(loc-epsilon*direction,-direction,max(0,2*reach-distance-epsilon))
    if second[0] is not None:
        raise ValueError("Mehrdeutige Oberfläche für den Strang.")
    return (loc,index,normal) if with_normal else (loc,index)


def _closed_mesh(samples, scale):
    flat = samples.shape[1] == 7
    pitch = max(scale*(0.003 if flat else 0.0045),float(np.ptp(samples[:,:3],axis=0).max())/(200 if flat else 155))
    if np.min(samples[:,3])*(FLAT_FACTOR if flat else 1) < pitch*1.5:
        raise ValueError("Der Strang ist für diese Länge zu dünn.")
    verts, faces = iso_mesh(samples, pitch)
    bm = bmesh.new()
    try:
        for co in verts:
            bm.verts.new(co)
        bm.verts.ensure_lookup_table()
        for f in faces:
            bm.faces.new([bm.verts[i] for i in f])
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        if not bm.faces or any(not e.is_manifold or not e.is_contiguous for e in bm.edges) or any(
                not v.is_manifold for v in bm.verts) or any(f.calc_area() <= pitch*pitch*1e-8 for f in bm.faces):
            raise ValueError("Der Strang ergibt kein geschlossenes Netz.")
        visited = {bm.verts[0]}
        queue = list(visited)
        while queue:
            v = queue.pop()
            for e in v.link_edges:
                other = e.other_vert(v)
                if other not in visited:
                    visited.add(other)
                    queue.append(other)
        if len(visited) != len(bm.verts) or bm.calc_volume(signed=True) <= 0:
            raise ValueError("Der Strang ergibt kein geschlossenes Netz.")
        tree = BVHTree.FromPolygons(verts, faces, all_triangles=True)
        if any(a < b and not set(faces[a]).intersection(faces[b]) for a,b in tree.overlap(tree)):
            raise ValueError("Der Strang überschneidet sich selbst.")
        mesh = bpy.data.meshes.new("Strang")
        bm.to_mesh(mesh)
        for face in mesh.polygons:
            face.use_smooth = True
        return mesh
    finally:
        bm.free()


def _preset_mesh(graph,scale,verts,tris):
    curves = _strand_curves(graph,scale,verts,tris)
    positions,faces = preset_geometry(graph,curves,scale)
    plane = mirror_plane(graph,scale)
    if plane is not None:
        tree = BVHTree.FromPolygons(verts.tolist(),tris.tolist(),all_triangles=True)
        mirrored = reflected_samples(np.concatenate(curves),graph,tree,scale,_cast)
        splits = np.cumsum([len(curve) for curve in curves[:-1]])
        reflected,second = preset_geometry(graph,np.split(mirrored,splits),scale,mirror=True,reference=curves)
        side = np.sign(positions[0,0]-plane)
        if np.any((positions[:,0]-plane)*side <= 0) or np.any((reflected[:,0]-plane)*side >= 0):
            raise ValueError("Die Spiegelung passt nicht eindeutig auf dieselbe Oberfläche.")
        faces.extend([len(positions)+i for i in face] for face in second)
        positions = np.concatenate((positions,reflected))
    mesh = bpy.data.meshes.new("Strang")
    mesh.from_pydata(positions.tolist(),[],faces)
    if graph["profile"] != "zipper":
        for face in mesh.polygons:
            face.use_smooth = True
    return mesh


def _evaluated_mesh(graph,scale,verts,tris,samples=None):
    if profile(graph) in PRESETS:
        return _preset_mesh(graph,scale,verts,tris)
    if samples is None:
        samples = _samples(graph,scale,verts,tris)
    if mirror_plane(graph,scale) is None:
        return _closed_mesh(samples,scale)
    tree = BVHTree.FromPolygons(verts.tolist(),tris.tolist(),all_triangles=True)
    mirror = reflected_samples(samples,graph,tree,scale,_cast)
    parts = []
    try:
        parts.append(_closed_mesh(samples,scale))
        parts.append(_closed_mesh(mirror,scale))
        first,second = parts
        offset = len(first.vertices)
        positions = [tuple(v.co) for part in parts for v in part.vertices]
        faces = [tuple(p.vertices) for p in first.polygons]
        faces.extend(tuple(i+offset for i in p.vertices) for p in second.polygons)
        combined = bpy.data.meshes.new("Strang")
        combined.from_pydata(positions,[],faces)
        for face in combined.polygons:
            face.use_smooth = True
        return combined
    finally:
        for part in parts:
            bpy.data.meshes.remove(part)


FOLLOW_WARNING = "Der Strang wurde beibehalten. Die verformte Bindung ist nicht eindeutig."


def snapshot(obj):
    """The surface before a brush write, when strands hang on it; None otherwise."""
    if not _outputs(obj.name):
        return None
    try:
        return surface(obj.name, verified=obj)
    except ValueError:
        return None


def follow_surface(obj, changes, original=None, *, remesh_from=None, voxel=None):
    """Carry every strand of obj onto its changed surface (sculpt, remesh). A strand that cannot follow stays
    as it was and only gives a warning: it never blocks other tools. original = snapshot() before a brush."""
    outputs = _outputs(obj.name,original)
    if not outputs:
        return None
    try:
        current = surface(obj.name, verified=obj)
    except ValueError:
        return FOLLOW_WARNING
    warning = None
    for out in outputs:
        if out.get(BINDING) == current[1]:
            continue
        try:
            changes.append(_follow(out,original,current,remesh_from,voxel))
        except (ValueError,np.linalg.LinAlgError):
            warning = FOLLOW_WARNING
    return warning


def _follow(out, original, current, remesh_from, voxel):
    old_graph, old_binding, old_mesh = out[GRAPH],out[BINDING],out.data
    _,key,scale,pos,tris = current
    if original is None or old_binding != original[1]:
        raise ValueError(FOLLOW_WARNING)
    # First follow the actual brush edit in its original triangle frames. Never
    # fall back to a nearest surface when the correspondence check failed.
    graph = json.loads(old_graph)
    brushed = remesh_from if voxel is not None else current
    if brushed is None:
        raise ValueError(FOLLOW_WARNING)
    if brushed[1] != original[1]:
        graph = transport(graph,original,brushed,_cast)
    samples = _samples(graph,scale,pos,tris)
    if voxel is not None:
        verify_remesh(graph,brushed,current,samples,voxel,_cast)
    mesh = _evaluated_mesh(graph,scale,pos,tris,samples)
    for material in old_mesh.materials:
        mesh.materials.append(material)
    out.data = mesh
    out[GRAPH] = json.dumps(graph,ensure_ascii=False,separators=(",",":"))
    out[BINDING] = key
    return out,old_graph,old_binding,old_mesh


def finish_follow(change,rollback=False):
    if not change:
        return
    out,old_graph,old_binding,old_mesh = change
    if rollback:
        mesh = out.data
        out.data = old_mesh
        out[GRAPH],out[BINDING] = old_graph,old_binding
    else:
        mesh = old_mesh
    if mesh.users == 0:
        bpy.data.meshes.remove(mesh)


def save(project, body):
    if not project.user_lock:
        raise ValueError("Strang ist nur im Bearbeiten-Modus verfügbar.")
    require_scene(project)
    if project.state.get("active") != body.get("version"):
        raise ValueError("Die Szene wurde geändert. Strang neu öffnen.")
    name = body.get("object")
    current = work_surface(project,name,body.get("strand"),body.get("scale"))
    obj,key,scale,pos,tris = current
    if "strand" not in body:
        raise ValueError("Wähle einen vorhandenen oder neuen Strang.")
    if obj and body.get('uid',obj.session_uid)!=obj.session_uid:
        raise ValueError("Target changed. Reopen Strand.")
    outputs = _outputs(name)
    strand = body["strand"]
    old = None if strand is None else _select(outputs,strand)
    if key != body.get("binding"):
        raise ValueError("Strangbindung ungültig. Die Oberfläche wurde geändert.")
    if old and old.get(BINDING) != key:
        if body.get("recover") is not True or recovery_preview(project,current,old) is None:
            raise ValueError("Strangbindung ungültig. Die Oberfläche wurde geändert.")
    graph = body.get("graph")
    mesh = _evaluated_mesh(graph,scale,pos,tris)
    ensure_object_mode()
    previous = old.data if old else None
    before = old.get(GRAPH) if old else None
    before_binding = old.get(BINDING) if old else None
    out = old or bpy.data.objects.new(_new_name(name or "XZ",outputs),mesh)
    if not old:
        bpy.context.scene.collection.objects.link(out)
        out.matrix_world = obj.matrix_world.copy() if obj else Matrix.Rotation(1.5707963267948966,4,"X")
    else:
        out.data = mesh
        for material in previous.materials:
            mesh.materials.append(material)
    former = dict((k,out.get(k)) for k in (SOURCE,TARGET))
    assigned = obj and not obj.get('chisel_sculpt_uuid')
    if obj:
        if assigned:
            obj['chisel_sculpt_uuid'] = uuid4().hex
        out[TARGET] = obj['chisel_sculpt_uuid']
    else:
        out[PLANE] = scale
    out[SOURCE] = name
    # Existing IDs (including legacy IDs) persist across normal edits and renames after the first write.
    before_id = out.get(STRAND_ID)
    out[STRAND_ID] = _id(out) if old else uuid4().hex
    out[BINDING] = key
    out[GRAPH] = json.dumps(graph, ensure_ascii=False, separators=(",", ":"))
    from . import sculpt_guard
    history = sculpt_guard.history(project)
    try:
        meta = checkpoint(project, out.name, author="user", tool="viewer_strand", thumbnail=False)
    except Exception:
        if sculpt_guard.publication_uncertain(project,history):
            raise ValueError(sculpt_guard.UNCERTAIN)
        if assigned:
            del obj['chisel_sculpt_uuid']
        if old:
            for k,v in former.items():
                if v is None:
                    if k in out: del out[k]
                else: out[k] = v
            out.data = previous
            out[GRAPH] = before
            if before_id is None:
                del out[STRAND_ID]
            else:
                out[STRAND_ID] = before_id
            if before_binding is None:
                del out[BINDING]
            else:
                out[BINDING] = before_binding
        else:
            bpy.data.objects.remove(out, do_unlink=True)
        bpy.data.meshes.remove(mesh)
        raise
    if previous and previous.users == 0:
        bpy.data.meshes.remove(previous)
    return dict(version=meta["id"],mesh=out.name,strand=_id(out),strands=_listing(_outputs(name)))
