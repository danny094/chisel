# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Preview an isolated two-bone binding. Commit only the reviewed pose and seam pairs."""
from collections import Counter, defaultdict
import hashlib
import json
import uuid
from mathutils import Vector
import bpy
from .mask_objects import is_mask
from .rig_graph import check
from .ops.base import op_ctx
from .ops.versions import checkpoint

KEY = "chisel_rig_v1"


def candidates(rest, faces, posed):
    # Only a unique pair in one island, with two opposed matching border
    # segments on both sides and measurable separation in this pose.
    bypos = defaultdict(list)
    for i, p in enumerate(rest):
        bypos[tuple(p)].append(i)
    edges = Counter()
    adj = defaultdict(set)
    for loop in faces:
        for a, b in zip(loop, loop[1:]+loop[:1]):
            edges[a, b] += 1
            adj[a].add(b)
            adj[b].add(a)
    boundary = {(a, b) for (a, b), n in edges.items() if n == 1 and (b, a) not in edges}
    links = defaultdict(list)
    for a, b in boundary:
        links[a].append((b, 1))
        links[b].append((a, -1))
    islands = {}
    for i in adj:
        if i in islands:
            continue
        todo = [i]
        while todo:
            j = todo.pop()
            if j in islands:
                continue
            islands[j] = i
            todo.extend(adj[j]-islands.keys())
    out = []
    for ids in bypos.values():
        if len(ids) != 2:
            continue
        a, b = ids
        if islands.get(a) != islands.get(b) or len(links[a]) != 2 or len(links[b]) != 2:
            continue
        if not all(len(bypos[tuple(rest[u])]) == 2 and
                   any(v != u and e == -d and rest[v] == rest[u] for v, e in links[b])
                   for u, d in links[a]):
            continue
        dist = (posed[a]-posed[b]).length
        if dist > 0.0001:
            out.append((a, b, dist))
    return sorted(out, key=lambda t:-t[2])


def points(m):
    bpy.context.view_layer.update()
    ob = m.evaluated_get(bpy.context.evaluated_depsgraph_get())
    return [ob.matrix_world @ v.co for v in ob.data.vertices]


def weights(m):
    return [{m.vertex_groups[g.group].name:g.weight for g in v.groups} for v in m.data.vertices]


def fingerprint(m):
    return hashlib.sha256(repr(([tuple(v.co) for v in m.data.vertices], [tuple(p.vertices) for p in m.data.polygons], weights(m), list(map(list, m.matrix_world)))).encode()).hexdigest()


def trial(m, rig, owned, choose, commit_mesh=None):
    if choose or not owned:
        check(not any(g.lock_weight for g in m.vertex_groups), 'locked')
    obj = m.copy()
    obj.data = m.data.copy()
    mesh = obj.data
    try:
        bpy.context.scene.collection.objects.link(obj)
        for b in rig.data.bones:
            b.use_deform=True
        if owned:
            obj.modifiers[0].object = rig
        else:
            rig.data.pose_position = 'REST'
            with op_ctx():
                bpy.ops.object.select_all(action='DESELECT')
                obj.select_set(True)
                rig.select_set(True)
                bpy.context.view_layer.objects.active = rig
                check('FINISHED' in bpy.ops.object.parent_set(type='ARMATURE_AUTO', keep_transform=True))
            rig.data.pose_position = 'POSE'
        check(len(obj.modifiers) == 1 and obj.modifiers[0].object == rig)
        check(set(obj.vertex_groups.keys()) == set(rig.data.bones.keys()))
        before = points(obj)
        w = weights(obj)
        check(all(sum(r.values()) > 1e-6 for r in w))
        rest = [m.matrix_world @ v.co for v in mesh.vertices]
        faces = [list(f.vertices) for f in mesh.polygons]
        gaps = candidates(rest, faces, before)
        valid = {(a, b) for a, b, _ in gaps}
        chosen = set(map(tuple, choose))
        check(chosen <= valid, 'stale')
        for a, b in chosen:
            # The lower index is displayed as the reference, the partner alone changes.
            for group in obj.vertex_groups:
                if group.name in w[a]:
                    group.add([b], w[a][group.name], 'REPLACE')
                elif group.name in w[b]:
                    group.remove([b])
        mesh.update()
        if chosen:
            updated  =  weights(obj)
            for a, b in chosen:
                check(updated[b] == w[a], 'weights')
        pts = points(obj)
        check(all((pts[a]-pts[b]).length < 1e-6 for a, b in chosen))
        changed  =  {b for _, b in chosen}
        check(all((p-q).length < 1e-7 for i, (p, q) in enumerate(zip(before, pts)) if i not in changed))
        mesh.calc_loop_triangles()
        view = dict(points=[list(p) for p in pts], triangles=[list(t.vertices) for t in mesh.loop_triangles],
                  gaps = [[a, b, d*1000, (pts[a]-pts[b]).length*1000] for a, b, d in gaps], fixes=choose)
        if commit_mesh is not None:
            commit_mesh.append(mesh)
        return view, weights(obj)
    finally:
        bpy.data.objects.remove(obj, do_unlink=True)
        if not mesh.users and not commit_mesh:
            bpy.data.meshes.remove(mesh)


def skin(project, stored, data, nodes, rig, result):
    from .rig_studio import _signature
    scene = bpy.context.scene
    meshes = [o for o in scene.objects if o.type == 'MESH']
    arms = [o for o in scene.objects if o.type == 'ARMATURE' and o.get(KEY) == stored['revision']]
    check(len(meshes) == len(arms) == 1 and not is_mask(meshes[0]), 'single')
    middle  =  next((n for n in nodes.values() if n['kind'] == 'hinge' and n['parent']), None)
    check(middle and len(nodes) == 3 and any(n['parent'] == middle['id'] for n in nodes.values()), 'chain')
    m, old = meshes[0], arms[0]
    check(not m.library and not m.data.library and not m.animation_data, 'external')
    check(_signature(old) == stored['signature'] and not old.animation_data and not old.children and not old.constraints and
          not any(p.constraints for p in old.pose.bones) and not m.data.shape_keys and m.data.users == 1, 'external')
    check(len(nodes) == 3 and len(old.data.bones) == 2 and
          all({k:v for k, v in n.items() if k != 'angles'} == {k:v for k, v in nodes[n['id']].items() if k != 'angles'} for n in stored['nodes']), 'external')
    owned = bool(stored.get('bound'))
    if owned:
        check(stored['bound'] == fingerprint(m) and len(m.modifiers) == 1 and m.modifiers[0].type == 'ARMATURE'
              and m.modifiers[0].object == old and m.modifiers[0].use_vertex_groups and m.modifiers[0].show_viewport, 'external')
        check(not data.get('bind') and not data.get('fixes'), 'external')
    else:
        check(not any(g.lock_weight for g in m.vertex_groups), 'locked')
        check(not m.vertex_groups and not m.modifiers and not any(getattr(md, 'object', None) == old for ob in scene.objects for md in ob.modifiers), 'weights')
    keep = []
    view, w = trial(m, rig, owned, data.get("fixes", []), keep if not owned and data["action"] == "save" else None)
    sig = hashlib.sha256(json.dumps([view, w, stored['revision']], sort_keys=True).encode()).hexdigest()
    result.update(skin=view, stamp=sig, bound=owned)
    if data['action'] != 'save':
        return
    if data.get('stamp') != sig:
        if keep:
            bpy.data.meshes.remove(keep[0])
        check(False, 'stale')
    initial = m.data
    prior = scene[KEY]
    rev = uuid.uuid4().hex
    state = {p.name:(p.rotation_quaternion.copy(), p.bone.use_deform) for p in old.pose.bones}
    mod = None
    try:
        if not owned:
            # Preserve Blender's native deform layer exactly. VertexGroup.add
            # rounds small automatic heat-weight overshoots down to 1.0.
            m.data = keep[0]
            check(weights(m) == w, 'external')
            mod = m.modifiers.new(name='Armature', type='ARMATURE')
            mod.object = old
        for p in old.pose.bones:
            p.bone.use_deform = True
            p.rotation_quaternion = rig.pose.bones[p.name].rotation_quaternion
        old[KEY] = rev
        actual = points(m)
        check(max((p-q).length for p, q in zip(actual, map(Vector, view['points']))) < 1e-6)
        scene[KEY] = json.dumps(dict(nodes=list(nodes.values()), revision=rev, signature=_signature(old), bound=fingerprint(m)))
        # Never include the temporary rig in the checkpoint.
        scene.collection.objects.unlink(rig)
        meta = checkpoint(project, 'Rig Studio', author='user', tool='viewer_rig', thumbnail=False)
        result.update(bound=True, revision=rev, version=meta['id'])
        result['skin']['fixes'] = []
    except Exception:
        scene[KEY] = prior
        old[KEY] = stored['revision']
        for p in old.pose.bones:
            p.rotation_quaternion, p.bone.use_deform=state[p.name]
        if mod:
            m.modifiers.remove(mod)
        if not owned:
            m.data = initial
            bpy.data.meshes.remove(keep[0])
        bpy.context.view_layer.update()
        raise
