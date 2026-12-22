# SPDX-License-Identifier: AGPL-3.0-or-later
"""Publish one join checkpoint. Session undo swaps only the joined objects."""
from contextlib import contextmanager
from copy import copy, deepcopy
from pathlib import Path
import json
import shutil
from tempfile import TemporaryDirectory
from uuid import uuid4

import bpy

from . import sculpt_guard as guard, sculpt_masks as masks, sculpt_join_mesh as geometry
from .ops.base import ToolError
from .ops.fingerprint import scene_fingerprint
from .ops.versions import checkpoint
from .project import EventHub
from .strand_actions import detach
from .viewer_clipboard import write_store


def _raw(project):
    path=project.root/masks.FILE
    return path.read_bytes() if path.exists() else None


def _publish(project, state, content):
    previous=project.state
    path=project.root/masks.FILE
    original=_raw(project)
    def save(value):
        if value is None:
            path.unlink(missing_ok=True)
        else:
            write_store(path,value)
    try:
        if content!=original:
            save(content)
        project.state=state
        project._save()
    except Exception:
        project.state=previous
        try:
            if original!=_raw(project):
                save(original)
        except Exception as error:
            project._sculpt_uncertain=True
            raise ToolError(guard.UNCERTAIN) from error
        raise


def _frame(project,parts,path,content):
    bpy.data.libraries.write(str(path),set(parts))
    return dict(path=path,names=[o.name for o in parts],collections=[o.users_collection[0] for o in parts],
                slots=[list(o.data.materials) for o in parts],content=content,
                rows=deepcopy(project.state.get("masks",[])),version=project.state["active"])


def _token(project,parts):
    return geometry.signature(project,parts,masks._read(project))


def _fields(obj):
    return {key:obj.get(key) for key in ("chisel_stamp",masks.KEY)}


def _assign(obj,me,fields):
    obj.data=me
    for k,v in fields.items():
        if v is not None:
            obj[k]=v
        elif k in obj:
            del obj[k]


@contextmanager
def transaction(project, parts, mesh):
    # Reserve and render in a private directory. No event or live index change
    # until the checkpoint, mesh, Edit rows and mask payload have all succeeded.
    tmp=TemporaryDirectory(dir=project.root,prefix=".object-join-")
    root=Path(tmp.name)
    stage=copy(project)
    stage.state=deepcopy(project.state)
    stage.versions_dir=root
    stage.state_file=root/"stage.json"
    stage.events=EventHub()
    stage.mask_bytes=_raw(project)
    before=_frame(project,parts,root/'before.blend',stage.mask_bytes)
    active=parts[0]
    old,fields=active.data,_fields(active)
    try:
        with detach(project,parts[1:]):
            active.data=mesh
            yield stage
            bpy.context.view_layer.update()
            meta=checkpoint(stage,'Join: '+active.name,author="user",tool="viewer_join",thumbnail=False)
            after=_frame(stage,[active],root/'after.blend',stage.mask_bytes)
            # The candidate UUID is distinct from the old topology. The mask
            # index is published below, so do not resolve it in this step.
            stamp=geometry.signature(stage,[active],{'generation':json.loads(stage.mask_bytes)['generation'] if stage.mask_bytes else ''})
            directory=project.versions_dir/meta["id"]
            if directory.exists():
                raise ToolError(guard.STALE)
            (root/meta["id"]).rename(directory)
            try:
                _publish(project,stage.state,stage.mask_bytes)
            except Exception:
                if not getattr(project,"_sculpt_uncertain",False):
                    shutil.rmtree(directory)
                raise
    except Exception:
        _assign(active,old,fields)
        tmp.cleanup()
        raise
    if not old.users:
        bpy.data.meshes.remove(old)
    project.saved_fp=stage.saved_fp
    project._object_join=dict(before=before,after=after,dir=tmp,token=stamp,key=uuid4().hex,joined=True)
    project.events.publish("version",meta)
    project.events.publish("masks",{})


def result(project,obj):
    h=project._object_join
    return dict(object=obj.name,version=project.state['active'],key=h['key'],joined=h['joined'],
                points=len(obj.data.vertices),faces=len(obj.data.polygons))


def swap(project,body):
    state=getattr(project,"_object_join",None)
    if not state or body.get('key')!=state['key'] or state['joined']!=(body['action']=='undo'):
        raise ToolError(guard.STALE)
    undo=state['joined']
    prev,nxt=(state['after'],state['before']) if undo else (state['before'],state['after'])
    live=[bpy.context.scene.objects.get(n) for n in prev['names']]
    if (not all(live) or project.state.get('masks',[])!=prev['rows'] or _raw(project)!=prev['content']
            or project.state['active']!=prev['version'] or _token(project,live)!=state['token']
            or any(bpy.data.objects.get(n) for n in nxt['names'][1:])):
        raise ToolError(guard.STALE)
    from .strand_actions import check_part
    from .sculpt_strand import _outputs
    for obj in live:
        check_part(project,obj)
        if _outputs(obj.name):
            raise ToolError(guard.STALE)
    target=live[0]
    old,fields=target.data,_fields(target)
    initial=set(bpy.data.user_map())
    keep=set()
    try:
        with bpy.data.libraries.load(str(nxt['path']),link=False) as (_,dest):
            dest.objects=nxt['names'][:]
        new=dest.objects
        if not all(new):
            raise ToolError(guard.STALE)
        for o,slots in zip(new,nxt['slots']):
            for i,material in enumerate(slots):
                o.data.materials[i]=material
        with detach(project,live[1:]):
            _assign(target,new[0].data,_fields(new[0]))
            for obj,coll in zip(new[1:],nxt['collections'][1:]):
                coll.objects.link(obj)
            bpy.context.view_layer.update()
            updated=dict(project.state,active=nxt['version'],masks=deepcopy(nxt['rows']))
            stage=copy(project)
            stage.state=updated
            step=[target,*new[1:]]
            token=geometry.signature(stage,step,{'generation':json.loads(nxt['content'])['generation'] if nxt['content'] else ''})
            _publish(project,updated,nxt['content'])
            keep={target.data,*new[1:],*(o.data for o in new[1:])}
    except Exception:
        _assign(target,old,fields)
        raise
    finally:
        imported=set(bpy.data.user_map())-initial-keep
        if imported:
            bpy.data.batch_remove(ids=imported)
        bpy.context.view_layer.update()
    if not old.users:
        bpy.data.meshes.remove(old)
    state.update(joined=not undo,token=token)
    project.saved_fp=scene_fingerprint()
    project.events.publish("active",{"id":nxt['version']})
    project.events.publish("masks",{})
    return result(project,target)
