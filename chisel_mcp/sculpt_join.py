# SPDX-License-Identifier: AGPL-3.0-or-later
"""Topology-preserving object join. Voxel fusion stays on sculpt_parts.merge."""
import base64
from copy import deepcopy
import json
from uuid import uuid4

import bpy

from . import sculpt_masks as masks, sculpt_handoff as hand, sculpt_guard as guard
from . import sculpting, sculpt_strand, sculpt_transform, wire_edges
from . import sculpt_join_mesh as geometry, sculpt_join_history as history
from .ops.base import ToolError
from .ops.owner import require_scene
from .strand_actions import check_part


def _parts(project, body):
    active = body.get("active")
    names = body.get("objects")
    if (not isinstance(names,list) or len(set(names)) != len(names) or len(names)<2
            or active not in names or any(not isinstance(n,str) for n in names)):
        raise ToolError(guard.STALE)
    parts = []
    for name in [active]+[n for n in names if n!=active]:
        obj = sculpting.target(name, project)
        if (obj.session_uid != body["expected"].get(name) or not obj.visible_get()
                or obj not in bpy.context.scene.objects[:] or sculpt_strand._outputs(name)
                or len(obj.users_collection)!=1 or obj.users != 1
                or not (obj.get('chisel_mask') or sculpt_transform._created_here(project,obj))):
            raise ToolError(geometry.UNSAFE)
        check_part(project,obj)
        parts.append(obj)
    if any(not row.get("space") and row.get("verts") for row in project.masks()):
        raise ToolError(geometry.UNSAFE)
    count = sum(len(obj.data.vertices) for obj in parts)
    if parts[0].get("chisel_mask") and count>project.MAX_MASK_VERTS:
        raise ToolError(geometry.LIMIT)
    if count>sculpting.MAX_VERTS:
        raise ToolError("Joined mesh exceeds the Sculpt limit.")
    return parts, count


def _transfer(store, parts, count):
    owners = [masks._part(store, obj) for obj in parts]
    if not any(owners):
        return None
    target = parts[0]
    owner = target.get(masks.KEY) or uuid4().hex
    result = deepcopy(owners[0]) if owners[0] else dict(folder=None,active=None)
    if owners[0]:
        store.setdefault('surfaces',{}).setdefault(owner,{})[result['mesh']] = owners[0]
        result.setdefault('sourceMesh',owners[0]['mesh'])
    result.update(masks=[],mesh=uuid4().hex)
    if target.get('chisel_mask'):
        result['editId'] = target['chisel_mask']
    names, ids = set(), set()
    start = 0
    for obj, source in zip(parts, owners):
        size = len(obj.data.vertices)
        for row in source['masks'] if source else ():
            w = base64.b64decode(row['weights'],validate=True)
            if len(w)!=size or max(w,default=0)>100:
                raise ToolError(masks.WRONG)
            label, suffix = row['name'], 2
            while label.casefold() in names:
                label = row['name'][:37] + ' · ' + str(suffix)
                suffix += 1
            mid = row['id'] if row['id'] not in ids else uuid4().hex
            names.add(label.casefold())
            ids.add(mid)
            raw = bytes(start)+w+bytes(count-start-size)
            result['masks'].append(dict(row,id=mid,name=label,weights=base64.b64encode(raw).decode()))
        start += size
    store['parts'][owner]=result
    store['generation']=uuid4().hex
    return owner, result


def _records(project, parts, transfer):
    target=parts[0]
    removed={o.get("chisel_mask") for o in parts[1:]}-{None}
    archive=project.state.setdefault("removed_edit",{})
    rows=[]
    for row in project.masks():
        mid=row["id"]
        if mid in removed:
            archive[mid]=dict(row=row,folder=next(f for f in project.folders() if f["id"]==row["folder"]))
            continue
        if mid==target.get("chisel_mask"):
            old=row
            row=hand.record(project,target,row,True)
            row['wires']=wire_edges.checked(wire_edges.read(target.data),row['verts'],row['faces'])
            row['sculpt_precision']=True
            if transfer and transfer[1]['masks']:
                row['sculpt_attributes']=True
            row['sculpt_stamps']=[*old.get('sculpt_stamps',[]),hand.stamp(old)]
            target['chisel_stamp']=hand.stamp(row)
            for saved in (old,row):
                project.state.setdefault('join_rows',{}).setdefault(mid,{})[hand.stamp(saved)]=saved
        rows.append(row)
    project.state['masks']=rows
    if transfer:
        owner,result=transfer
        target[masks.KEY]=owner
        target.data[masks.DATA]=result['mesh']
        result['topology']=masks.topology(target.data)
        result.setdefault('source',masks._signature(target))
        result.setdefault('origin',None)


def command(app, project, body):
    with project._lock:
        require_scene(project)
        if (app.project is not project or not project.user_lock or getattr(project,'_sculpt_uncertain',False)
                or body.get("scope")!=project.reference_scope or body.get("version")!=project.state.get("active")):
            raise ToolError(guard.STALE)
        op=body.get("action")
        if op in ("undo","redo"):
            return history.swap(project,body)
        parts,count=_parts(project,body)
        store=masks._read(project)
        key=geometry.signature(project,parts,store)
        if op=='preview':
            if (store["generation"]!=body.get("generation") or
                    guard.revision(project,parts[0],*sculpting.mesh_surface_arrays(parts[0].data))!=body.get('revision')):
                raise ToolError(guard.STALE)
            return dict(signature=key,count=count,editLimit=project.MAX_MASK_VERTS)
        if op!='apply' or body.get('signature')!=key:
            raise ToolError(guard.STALE)
        transfer=_transfer(store,parts,count)
        target=parts[0]
        with geometry.candidate(parts) as mesh:
            with history.transaction(project,parts,mesh) as staged:
                _records(staged,parts,transfer)
                if transfer:
                    staged.mask_bytes=json.dumps(store,separators=(",",":")).encode()
        return history.result(project,target)
