# SPDX-License-Identifier: AGPL-3.0-or-later
"""A single Hair Curves object on a skin, with a non-scene GN point source."""
import json
import hashlib
import bpy
import numpy as np
from .math3 import Conflict
from .shape import fibers,validate
from .nodes import install,evaluated
from .profile import sample

KEY="chisel_groom_v1"
UNSAFE="Haardaten extern geändert. Bitte prüfen / Hair data changed outside Groom. Check before editing."


def find(obj):
    items=[o for o in bpy.context.scene.objects if KEY in o and (o.parent==obj or getattr(o.data,"surface",None)==obj)]
    if len(items)>1:
        raise Conflict(UNSAFE)
    return items[0] if items else None


def carrier(o):
    if len(o.modifiers)!=1 or o.modifiers[0].type!='NODES':
        raise Conflict(UNSAFE)
    group=o.modifiers[0].node_group
    return next(n for n in group.nodes if n.type=='OBJECT_INFO').inputs['Object'].default_value


def stamp(ob):
    h=hashlib.sha256()
    def add(x):
        h.update(str(x).encode())
    add(ob.get(KEY))
    for o in (ob,carrier(ob)):
        add((o.name,o.hide_render,o.hide_viewport,tuple(map(tuple,o.matrix_basis)),len(o.constraints),
             len(o.data.materials),len(o.children),len(o.users_collection),o.animation_data is not None))
        for a in sorted(o.data.attributes,key=lambda x:x.name):
            if a.name.startswith('.selection'):
                continue
            add((a.name,a.domain,a.data_type,len(a.data)))
            if a.data_type in ('FLOAT_VECTOR','FLOAT','INT','INT8','BOOLEAN','FLOAT2'):
                n={'FLOAT_VECTOR':3,'FLOAT2':2}.get(a.data_type,1)
                buf=np.empty(len(a.data)*n,np.float32 if a.data_type.startswith('FLOAT') else np.int32)
                a.data.foreach_get('vector' if n>1 else 'value',buf)
                h.update(buf.tobytes())
            else:
                raise Conflict(UNSAFE)
    m=ob.modifiers[0]
    add((m.show_viewport,m.show_render))
    for node in m.node_group.nodes:
        add((node.name,node.bl_idname,node.mute,getattr(node,'operation',None),getattr(node,'data_type',None)))
        for socket in node.inputs:
            v=getattr(socket,'default_value',None)
            add(tuple(v) if hasattr(v,'__len__') and not isinstance(v,(str,bpy.types.ID)) else getattr(v,'name',v))
    add(sorted((l.from_node.name,l.from_socket.identifier,l.to_node.name,l.to_socket.identifier) for l in m.node_group.links))
    return h.hexdigest()


def geometry_key(me):
    from ..sculpting import mesh_surface_arrays
    h=hashlib.sha256()
    for a in mesh_surface_arrays(me): h.update(a)
    return h.hexdigest()


def load(obj):
    o=find(obj)
    if not o:
        return None,dict(next=1,serial=1,tufts=[])
    if (o.parent!=obj or o.data.surface!=obj or o.mode!='OBJECT' or o.data.users!=1 or o.hide_get()
            or stamp(o)!=o.get('groom_stamp') or carrier(o).data.users!=1 or o.modifiers[0].node_group.users!=1):
        raise Conflict(UNSAFE)
    state=json.loads(o[KEY])
    if state.pop('surface')!=geometry_key(obj.data):
        raise Conflict(UNSAFE)
    return o,state


def build(obj,state,skin):
    ts=state['tufts']
    if not ts:
        return None
    guides={};ids=[];labels=[];anchors=[];dirs=[];sizes=[];radii=[];expected=[]
    for t in ts:
        validate(t,skin)
        q=guides[t['id']]=np.array(t['guide'])
        cfg=t['config']
        radii.extend((cfg['tip']+(cfg['root']-cfg['tip'])*sample(cfg['profile'],q))*.0005)
        ids.extend(t['ids'])
        labels.extend([t['id']]*len(t['ids']))
        anchors.extend(t['roots'])
        dirs.extend(t['dirs'])
        sizes.extend(t['lengths'])
        expected.extend(fibers(t,skin))
    roots=np.array([skin.point(a) for a in anchors])
    ob,p=install(obj,guides,roots,np.array(ids),np.array(labels),anchors,np.array(dirs),np.array(sizes),
                 {KEY:json.dumps(dict(state,surface=geometry_key(skin.mesh)),separators=(',',':'),allow_nan=False)},radii,np.array(expected))
    try:
        indices,groups,co=evaluated(ob)
        order=np.argsort(ids)
        if (not np.array_equal(indices,np.array(ids)[order]) or not np.array_equal(groups,np.array(labels)[order])
                or not np.allclose(co*1000,np.array(expected)[order],rtol=0,atol=.00015)):
            raise Conflict("Vorschau weicht ab / Native hair differs from preview")
        ob['groom_stamp']=stamp(ob)
        return ob
    except Exception:
        drop(ob)
        raise


def drop(o):
    if o is None: return
    p=carrier(o)
    data=o.data
    group=o.modifiers[0].node_group
    bpy.data.objects.remove(o,do_unlink=True)
    if not data.users: bpy.data.hair_curves.remove(data)
    if not group.users: bpy.data.node_groups.remove(group)
    if not p.users:
        me=p.data
        bpy.data.objects.remove(p)
        if not me.users: bpy.data.meshes.remove(me)


class Swap:
    def __init__(self,obj,state,skin):
        self.old,_=load(obj)
        self.new=build(obj,state,skin)
        if self.old:
            self.collection=self.old.users_collection[0]
            self.collection.objects.unlink(self.old)

    def finish(self):
        drop(self.old)

    def rollback(self):
        if self.old:
            self.collection.objects.link(self.old)
        drop(self.new)
