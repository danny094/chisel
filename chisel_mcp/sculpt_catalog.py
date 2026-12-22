# SPDX-License-Identifier: AGPL-3.0-or-later
"""Resolve the parts tree from this scene. Names are labels, never new bindings."""
from datetime import datetime
import bpy
from . import sculpt_masks as masks, sculpt_handoff as hand, sculpt_guard as guard
from . import sculpt_transform, sculpting, face_groups
from .ops.base import ToolError
from .ops.owner import require_scene

def remember_bindings(project):
    from . import sculpt_strand as strand
    project._strand_targets = frozenset(
        base.get('chisel_mask') for obj in bpy.context.scene.objects
        if obj.get(strand.GRAPH) and (base := strand.owner(obj)) and base.get('chisel_mask'))


def catalog(project):
    from . import sculpt_strand as strand
    require_scene(project)
    remember_bindings(project)
    scene = bpy.context.scene.objects
    parts, curves = [], []
    for obj in scene:
        if obj.type != 'MESH':
            continue
        if obj.get(strand.GRAPH):
            name = obj.get(strand.SOURCE)
            owner = strand.owner(obj)
            curves.append(dict(uid=obj.session_uid,id=strand._id(obj), name=obj.name,
                               source=owner.name if owner else None, free=bool(obj.get('chisel_free_plane')),
                               missing=not owner and bool(name)))
            continue
        mid = obj.get('chisel_mask')
        row = project.mask(mid) if mid else None
        if mid and (not row or not row.get('space') or row.get('face_groups') is None):
            continue
        if obj.visible_get():
            parts.append(dict(name=obj.name, id=mid, uid=obj.session_uid,
                              native=not mid and sculpt_transform._created_here(project,obj)))
    return dict(parts=parts, strands=curves, version=project.state.get('active'),scope=project.reference_scope)


def tag(obj,row):
    obj['chisel_mask'] = row['id']
    obj['chisel_stamp'] = row.get('source_stamp',hand.stamp(row))
    obj['chisel_pivot'] = row['source_pivot']
    obj['chisel_rotation'] = row['source_rotation']
    if not obj.data.attributes.get(face_groups.GROUP_ATTR):
        face_groups.write_groups(obj.data, [1]*len(obj.data.polygons))


def reconnect(project, version):
    # Opening a checkpoint from before first Edit. Never remap an unrelated namesake.
    scene = bpy.context.scene.objects
    for row in project.masks():
        if not row.get('source_signature') or any(o.get('chisel_mask')==row['id'] for o in scene):
            continue
        sig = row['source_signature']
        obj = scene.get(sig[0])
        if (obj and obj.type=='MESH' and not obj.get('chisel_mask') and
                version==row['source_version'] and masks._signature(obj)==sig):
            tag(obj,row)
        else:
            raise ToolError('Original Sculpt mesh unavailable. Restore its version before editing.')


def index_native(project,obj,check):
    """Add a free Edit record to the existing Blender object; never recreate its data."""
    if not sculpt_transform._standalone(project,obj) or tuple(obj.scale)!=(1.,1.,1.):
        raise ToolError(hand.UNSAFE)
    from . import wire_edges
    me = obj.data
    if len(me.vertices)>project.MAX_MASK_VERTS:
        raise ToolError(hand.LIMIT)
    part = masks._part(masks._read(project),obj)
    group = me.attributes.get(face_groups.GROUP_ATTR)
    groups = hand.groups(me) if group else [1]*len(me.polygons)
    xyz = [list(obj.matrix_world @ v.co) for v in me.vertices]
    faces = [list(f.vertices) for f in me.polygons]
    project._check_net(xyz,faces,None)
    face_groups.checked_groups(groups,faces)
    if not faces or not 0<len(obj.name)<=40:
        raise ToolError(hand.INVALID)
    if check:
        return {'ready':True}
    state = project.state
    stamp = datetime.now().isoformat(timespec='microseconds')
    idx = state.get('next_mask',1)
    fi = state.get('next_folder',1)
    folders = list(project.folders())
    folder = next((f for f in folders if f.get('sculpt_objects')),None)
    if not folder:
        name = 'Sculpt'
        while any(f['name']==name for f in folders): name += ' +'
        folder = dict(id=f'f{fi:04d}',name=name,created=stamp,origin=[0,0,0],parent=None,sculpt_objects=True)
        folders.append(folder)
    pivot = list(obj.location)
    rotation = list(obj.matrix_basis.to_quaternion())
    row = dict(id=f'm{idx:04d}',folder=folder['id'],name=project._check_mask_name(obj.name,folder['id']),
               verts=xyz,faces=faces,wires=wire_edges.checked(wire_edges.read(me),xyz,faces),mir=list(range(len(xyz))),mirror=False,color='#cca678',
               face_groups=groups,space=True,object_origin=pivot,object_rotation=rotation,
               created=stamp,sculpt_precision=True,source_signature=masks._signature(obj),
               source_version=state['active'],source_pivot=pivot,source_rotation=rotation,
               sculpt_attributes=bool(hand.sensitive(me) or part and part['masks']))
    row['source_stamp']=hand.stamp(row)
    project.state = dict(state,folders=folders,masks=[*project.masks(),row],next_mask=idx+1,
                         next_folder=fi+int(len(folders)>len(state['folders'])))
    try:
        tag(obj,row)
        hand.validate(project,obj)
        project._save()
    except Exception:
        project.state=state
        for k in ('chisel_mask','chisel_stamp','chisel_pivot','chisel_rotation'):
            if k in obj: del obj[k]
        if not group and me.attributes.get(face_groups.GROUP_ATTR):
            me.attributes.remove(me.attributes[face_groups.GROUP_ATTR])
        raise
    project.events.publish('folders',{})
    project.events.publish('masks',{'id':row['id']})
    return {'id':row['id'],'stamp':hand.stamp(row),'bound':row['sculpt_attributes'],
            'revision':guard.revision(project,obj,*sculpting.mesh_surface_arrays(me))}


def action(app,project,body):
    require_scene(project)
    with project._lock:
        if app.project is not project or not project.user_lock or body.get('scope')!=project.reference_scope:
            raise ToolError(guard.STALE)
        if body.get('strand'):
            from . import strand_actions
            return strand_actions.action(project,body)
        obj = bpy.context.scene.objects.get(body.get('object',''))
        if not obj or obj.session_uid!=body.get('uid'):
            raise ToolError(guard.STALE)
        if body['action']=='renamePart':
            from .sculpt_lifecycle import rename
            if body.get('version')!=project.state['active']:
                raise ToolError(guard.STALE)
            return rename(project,obj,body.get('name'))
        if body['action'] in ('check','edit'):
            obj = sculpting.target(obj.name,project)
            if obj.get('chisel_mask') or body.get('revision')!=guard.revision(project,obj,*sculpting.mesh_surface_arrays(obj.data)):
                raise ToolError(guard.STALE)
            return index_native(project,obj,body['action']=='check')
        raise ToolError(guard.STALE)
