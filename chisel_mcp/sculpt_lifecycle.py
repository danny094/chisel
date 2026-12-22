# SPDX-License-Identifier: AGPL-3.0-or-later
"""Explicit object actions. Use the project lock and normal Versions recovery."""
import bpy
from . import mask_objects, sculpt_guard as guard, sculpt_handoff, sculpt_strand
from .ops.base import ToolError
from .ops.owner import require_scene
from .ops.versions import checkpoint
from .strand_actions import detach, check_part, BLOCK


def delete(project,names,expected=None):
    require_scene(project)
    with project._lock:
        if not project.user_lock or not names:
            raise ToolError(guard.STALE)
        parts=[]
        rows=[]
        for name in dict.fromkeys(names):
            obj=bpy.context.scene.objects.get(name)
            if (not obj or obj.get(sculpt_strand.GRAPH) or
                    (expected is not None and expected.get(name)!=obj.session_uid)):
                raise ToolError(guard.STALE)
            check_part(project,obj)
            if sculpt_strand._outputs(name):
                raise ToolError("Resolve attached strands before deleting this object.")
            if mask_objects.is_mask(obj):
                rows.append(sculpt_handoff.validate(project,obj))
            parts.append(obj)
        # Existing versions may predate an Edit object or its latest cage.
        # Save its recoverable state before removal, including stored mask IDs.
        if rows:
            checkpoint(project,"Before deleting: "+", ".join(names),author='user',tool='viewer_delete',thumbnail=False)
        old=project.masks()
        trash=project.state.get('removed_edit',{})
        removed={r['id']:dict(row=r,folder=next(f for f in project.folders() if f['id']==r['folder'])) for r in rows}
        with detach(project,parts):
            if rows:
                project.state["masks"]=[r for r in old if r["id"] not in removed]
                project.state["removed_edit"]={**trash,**removed}
            try:
                meta=checkpoint(project,'Deleted by you: '+', '.join(names),author='user',tool='viewer_delete',thumbnail=False)
            except Exception:
                if rows and not getattr(project,'_sculpt_uncertain',False):
                    project.state.update(masks=old,removed_edit=trash)
                    project._save()
                raise
        if rows:
            project.events.publish('masks',{'deleted':list(removed)})
        return {'deleted':names,'version':meta['id']}


def delete_edit(app,project,mid):
    with project._lock:
        if app.project is not project:
            raise ToolError(guard.STALE)
        rows=[o for o in bpy.context.scene.objects if o.get('chisel_mask')==mid]
        if len(rows)!=1:
            raise ToolError(guard.STALE)
        return delete(project,[rows[0].name])


def restore(project,vid):
    # Only an explicit history restore can bring a removed Edit record back.
    # The stable ID must actually exist in the requested Blender snapshot.
    with project._lock:
        archive=project.state.get('removed_edit',{})
        if archive:
            present={o.get('chisel_mask') for o in bpy.context.scene.objects}
            live={m['id']:m for m in project.masks()}
            for mid,entry in archive.items():
                if mid not in present:
                    live.pop(mid,None)
                elif mid not in live:
                    live[mid]=entry['row']
                    if not any(f['id']==entry['folder']['id'] for f in project.folders()):
                        project.state['folders'].append(dict(entry['folder'],parent=None))
            project.state['masks']=list(live.values())
        # A joined Blob acquires an Edit row only on first entering Edit.
        # Earlier snapshots contain the independent, unindexed Blob. Suspend
        # the later row until the matching checkpoint or tagged object returns.
        suspended = project.state.get("joined_native_rows", {})
        present = {o.get("chisel_mask") for o in bpy.context.scene.objects}
        live = {m['id']:m for m in project.masks()}
        for mid,row in list(live.items()):
            source = row.get("source_version")
            if (source and mid not in present and source != vid and
                    (project.version(source) or {}).get("tool") in {"viewer_join", "viewer_voxel"}):
                suspended[mid] = live.pop(mid)
        for mid,row in list(suspended.items()):
            if mid in present or row["source_version"] == vid:
                live[mid] = suspended.pop(mid)
        if suspended or "joined_native_rows" in project.state:
            project.state.update(masks=list(live.values()), joined_native_rows=suspended)
        from .sculpt_catalog import reconnect
        reconnect(project,vid)


def rename(project,obj,name):
    check_part(project,obj)
    name=str(name or '').strip()
    if not name or len(name)>40 or len(name.encode())>60 or bpy.data.objects.get(name):
        raise ToolError("Choose a unique short name.")
    row=sculpt_handoff.validate(project,obj) if mask_objects.is_mask(obj) else None
    if row:
        row=next(r for r in project.state["masks"] if r["id"]==row["id"])
        project._check_mask_name(name,row['folder'],row['id'])
    old=obj.name
    outputs=sculpt_strand._outputs(old)
    before=guard.history(project)
    try:
        obj.name=name
        if row: row['name']=name
        for out in outputs:
            out[sculpt_strand.SOURCE]=name
        step=checkpoint(project,"Rename: "+name,author="user",tool="viewer_sculpt",thumbnail=False)
    except Exception:
        if not guard.publication_uncertain(project,before):
            obj.name=old
            if row: row['name']=old
            for out in outputs: out[sculpt_strand.SOURCE]=old
            project._save()
        raise
    if row: project.events.publish('masks',{'id':row['id']})
    return dict(version=step["id"],object=obj.name)
