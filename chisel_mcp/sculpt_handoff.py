# SPDX-License-Identifier: AGPL-3.0-or-later
"""A free Edit cage already exists in Blender. Borrow its actual datablock.

The Edit record owns world coordinates. While publishing a Sculpt step, update
it under the same project lock as the .blend checkpoint. No conversion on entry.
"""
from datetime import datetime
import bpy
from . import face_groups, mask_objects, sculpt_guard, sculpt_masks
from .ops.base import ToolError
from .ops.owner import require_scene

INVALID = "Edit mesh or transform changed. Reopen the object."
UNSAFE = "Finish Edit operations and resolve modifiers, protection or bindings before Sculpt."
LIMIT = "Edit supports up to 20,000 points. Reduce interior resolution."


def stamp(row):
    return f'{len(row["verts"])}:{len(row["faces"])}:{row.get("changed") or row["created"]}'


def groups(me):
    attr = me.attributes.get(face_groups.GROUP_ATTR)
    if not attr or attr.domain != 'FACE' or attr.data_type != 'INT':
        raise ToolError(INVALID)
    return [x.value for x in attr.data]


def sensitive(me):
    return bool(me.uv_layers or me.shape_keys or len(me.materials)>1 or any(v.groups for v in me.vertices)
                or any(a.name not in ("position",face_groups.GROUP_ATTR,".edge_verts",".corner_vert",
                                      ".corner_edge",".select_vert",".select_edge",".select_poly",
                                      "sharp_face","sharp_edge") for a in me.attributes))


def validate(project, obj):
    if not project or not project.user_lock:
        raise ToolError(sculpt_guard.STALE)
    require_scene(project)
    row = project.mask(obj[mask_objects.MASK_KEY])
    if (not row or not row.get("space") or row.get("face_groups") is None
            or obj.mode != 'OBJECT' or obj.library or obj.data.library or obj.data.users != 1
            or obj.parent or obj.constraints or obj.modifiers or obj.data.shape_keys
            or any(row.get(k) for k in ("mirror","edit_guard","modifiers","rigid","cut_verts","smooth"))
            or any((row.get("form_rules") or {}).get(k) for k in ("lines","planes"))):
        raise ToolError(UNSAFE)
    from . import wire_edges
    me = obj.data
    if (wire_edges.read(me)!=row.get("wires",[]) or obj.get("chisel_stamp") != stamp(row) or len(me.vertices) != len(row["verts"])
            or [list(f.vertices) for f in me.polygons] != row["faces"]
            or groups(me) != row["face_groups"]):
        raise ToolError(INVALID)
    from mathutils import Matrix, Quaternion, Vector
    expected = Matrix.LocRotScale(Vector(row.get("object_origin",(0,0,0))),
                                  Quaternion(row.get("object_rotation",(1,0,0,0))),None)
    if any(abs(x-y)>2e-6 for a,b in zip(expected,obj.matrix_world) for x,y in zip(a,b)):
        raise ToolError(INVALID)
    # Confirm point identity against BOTH world positions and oriented polygons.
    if any(((obj.matrix_world @ v.co) - Vector(p)).length > max(2e-6,Vector(p).length*5e-7)
           for v,p in zip(me.vertices,row["verts"])):
        raise ToolError(INVALID)
    sculpt_masks._part(sculpt_masks._read(project), obj)
    if sensitive(me):
        if not hasattr(project,"_attribute_meshes"):
            project._attribute_meshes = set()
        project._attribute_meshes.add(row["id"])
    return row


def open_edit(project, mid, expected, revision=None):
    from . import sculpting
    candidates = [o for o in bpy.context.scene.objects if o.get(mask_objects.MASK_KEY)==mid and mid]
    if len(candidates)!=1 or not candidates[0].visible_get():
        raise ToolError(INVALID)
    obj = candidates[0]
    if obj.data.shape_keys:
        raise ToolError("Shape Keys: Sculpt cannot edit this basis safely.")
    with project._lock:
        row = validate(project, obj)
        if expected != (row.get("changed") or row["created"]):
            raise ToolError(sculpt_guard.STALE)
        if revision:
            if sculpt_guard.revision(project,obj,*sculpting.mesh_surface_arrays(obj.data)) != revision:
                raise ToolError(sculpt_guard.STALE)
            part = sculpt_masks._part(sculpt_masks._read(project),obj)
            from .groom.native import find
            if find(obj):
                raise ToolError("Groom: Haarbindung zuerst lösen / Attached hair prevents Edit")
            return {"id":mid, "bound":sensitive(obj.data) or bool(part and part["masks"])}
        return sculpting.mesh(obj.name, project)


def record(project, obj, row, topology_change):
    me = obj.data
    if len(me.vertices)>project.MAX_MASK_VERTS:
        raise ToolError(LIMIT)
    xyz = [list(obj.matrix_world @ v.co) for v in me.vertices]
    faces = [list(f.vertices) for f in me.polygons]
    project._check_net(xyz,faces,None)
    new = dict(row, verts=xyz, faces=faces, face_groups=face_groups.checked_groups(groups(me),faces),
               changed=datetime.now().isoformat(timespec="microseconds"))
    if sensitive(me):
        new["sculpt_attributes"] = True
    if topology_change:
        new["mir"] = list(range(len(xyz)))
        if row.get("form_rules"):
            # Only unconstrained face exemptions can arrive here.
            new["form_rules"] = dict(row["form_rules"],free=list(range(len(faces))))
    return new


def publish(project, obj, checkpoint, label, *, topology_change=False):
    if not mask_objects.is_mask(obj):
        return checkpoint(project,label,author="user",tool="viewer_sculpt")
    with project._lock:
        rows = project.state["masks"]
        index = next(i for i,r in enumerate(rows) if r["id"]==obj[mask_objects.MASK_KEY])
        old = rows[index]
        if stamp(old)!=obj.get("chisel_stamp"):
            raise ToolError(sculpt_guard.STALE)
        new = record(project,obj,old,topology_change)
        new["sculpt_stamps"] = [*old.get("sculpt_stamps",[]),stamp(old)]
        if not old.get("sculpt_stamps") and not old.get("sculpt_parent") and not sensitive(obj.data):
            # Edit saves outside Versions. Its last applied bevel can postdate
            # the parent .blend. Keep ONE pre-sculpt cage for explicit restore.
            new["sculpt_parent"] = dict(version=project.state["active"],row=old)
        rows[index] = new
        obj["chisel_stamp"] = stamp(new)
        before = sculpt_guard.history(project)
        try:
            meta = checkpoint(project,label,author="user",tool="viewer_sculpt")
        except Exception as error:
            if not sculpt_guard.publication_uncertain(project,before):
                rows[index] = old
                obj["chisel_stamp"] = stamp(old)
                try:
                    project._save()
                except OSError:
                    project._sculpt_uncertain = True
                    raise ToolError(sculpt_guard.UNCERTAIN) from error
            raise
        project.events.publish("masks",{"id":old["id"]})
        return meta


def restore(project, vid):
    """Only an explicit Versions restore can adopt a known previous Sculpt step."""
    with project._lock:
        if not project.state.get("masks"):
            return
        for i,row in enumerate(project.state["masks"]):
            initial = row.get("sculpt_parent")
            if initial and initial["version"] == vid:
                original = initial["row"]
                project.state["masks"][i] = dict(original,sculpt_stamps=[*row["sculpt_stamps"],stamp(row)],
                                                  sculpt_parent=initial)
        for obj in bpy.context.scene.objects:
            if not mask_objects.is_mask(obj):
                continue
            for i,row in enumerate(project.state["masks"]):
                prior = obj.get("chisel_stamp")
                if row["id"] == obj.get("chisel_mask") and prior != stamp(row):
                    snapshot = project.state.get("join_rows",{}).get(row["id"],{}).get(prior)
                    if snapshot:
                        # Returning to a Join snapshot must not forget its later
                        # remesh. Keep the verified stamps for forward restore.
                        stamps = [*snapshot.get("sculpt_stamps", ()),
                                  *row.get("sculpt_stamps", ()), stamp(row)]
                        project.state["masks"][i] = dict(snapshot, sculpt_stamps=list(dict.fromkeys(stamps)))
                        continue
                if row["id"] != obj[mask_objects.MASK_KEY] or stamp(row)==prior or prior not in row.get("sculpt_stamps",()):
                    continue
                new = record(project,obj,row,True)
                new["sculpt_stamps"] = [*row["sculpt_stamps"], stamp(row)]
                obj["chisel_stamp"] = stamp(new)
                project.state["masks"][i] = new

def update_positions(me, row):
    from mathutils import Vector, Quaternion
    q = Quaternion(row.get("object_rotation",(1,0,0,0))).inverted()
    origin = Vector(row.get("object_origin",(0,0,0)))
    for v, xyz in zip(me.vertices,row["verts"]):
        co = q @ (Vector(xyz)-origin)
        if (co-v.co).length > 1e-8:
            v.co = co
    me.attributes[face_groups.GROUP_ATTR].data.foreach_set("value",row["face_groups"])
    me.update()

def correspondence(base, result, origins):
    """Directed cycles and exact endpoint IDs. Never guess by proximity."""
    def cycle(indices):
        k = indices.index(min(indices))
        return tuple(indices[k:]+indices[:k])
    verts = [-1]*len(base.vertices)
    for i,j in enumerate(origins):
        if j >= 0:
            if verts[j] != -1:
                raise ToolError(INVALID)
            verts[j] = i
    lookup = {cycle(list(f.vertices)):f.index for f in result.polygons}
    faces = [lookup.get(cycle([verts[i] for i in f.vertices]), -1) for f in base.polygons]
    edges = [sorted(e.vertices) for e in result.edges]
    return dict(verts=verts,faces=faces,edges=edges)
