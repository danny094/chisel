# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tree actions. Compute union on a detached copy. Only publish the verified candidate."""
from contextlib import contextmanager

import bmesh
import bpy
from mathutils.bvhtree import BVHTree

from . import sculpt_guard as guard, sculpt_handoff as hand, sculpt_masks, sculpting
from . import sculpt_strand as strand, sculpt_threads
from .ops.base import ToolError
from .ops.versions import checkpoint
from .sculpt_remesh import _remesh_risks

CONTACT = "No safe solid contact. Check the strand and target."
BLOCK = "Resolve protection, attributes or bindings first."


def check_part(project, obj):
    if (obj.type != "MESH" or obj.library or obj.data.library or len(obj.users_scene)!=1
            or obj.parent or obj.children or obj.modifiers or obj.constraints or obj.data.shape_keys
            or obj.animation_data or obj.mode != 'OBJECT' or obj.data.users != 1
            or any(n.get("part")==obj.name for n in sculpt_threads.load(project, strict=True)["nodes"])):
        raise ToolError(BLOCK)


@contextmanager
def detach(project, objects):
    """Keep Blender IDs alive through the write. Restore collection membership on failure."""
    previous = guard.history(project)
    saved = [(o, list(o.users_collection)) for o in objects]
    try:
        for obj, collections in saved:
            for c in collections:
                c.objects.unlink(obj)
        bpy.context.view_layer.update()
        yield
    except Exception:
        if not guard.publication_uncertain(project,previous):
            for obj, collections in saved:
                for c in collections:
                    if obj.name not in c.objects:
                        c.objects.link(obj)
            bpy.context.view_layer.update()
        raise
    for obj,_ in saved:
        me = obj.data
        bpy.data.objects.remove(obj,do_unlink=True)
        if me.users == 0:
            bpy.data.meshes.remove(me)


def solid(me):
    bm = bmesh.new()
    try:
        bm.from_mesh(me)
        if (not bm.faces or any(not e.is_manifold or not e.is_contiguous for e in bm.edges)
                or any(f.calc_area()<=0 for f in bm.faces)):
            raise ToolError(CONTACT)
        return BVHTree.FromBMesh(bm),bm.calc_volume(signed=True)
    finally:
        bm.free()


def union(target, out):
    if len(target.data.vertices)+len(out.data.vertices)>250000:
        raise ToolError(BLOCK)
    tmp = target.copy()
    result = None
    try:
        bpy.context.scene.collection.objects.link(tmp)
        mod = tmp.modifiers.new('Chisel Strand','BOOLEAN')
        mod.operation, mod.solver, mod.object = 'UNION','EXACT',out
        graph = bpy.context.evaluated_depsgraph_get()
        graph.update()
        a,va = solid(target.data)
        bm=bmesh.new()
        try:
            bm.from_mesh(out.data)
            bm.transform(target.matrix_world.inverted() @ out.matrix_world)
            if not a.overlap(BVHTree.FromBMesh(bm)):
                raise ToolError(CONTACT)
        finally:
            bm.free()
        result=bpy.data.meshes.new_from_object(tmp.evaluated_get(graph),depsgraph=graph)
        _,vb=solid(result)
        if not vb>va>0:
            raise ToolError(CONTACT)
        if target.get("chisel_mask"):
            attr=result.attributes.get(hand.face_groups.GROUP_ATTR)
            if not attr:
                raise ToolError(BLOCK)
            for item in attr.data:
                if item.value<=0: item.value=1
        return result
    except Exception:
        if result and not result.users:
            bpy.data.meshes.remove(result)
        raise
    finally:
        bpy.data.objects.remove(tmp,do_unlink=True)


def merge(project,out,target,body):
    check_part(project,target)
    original=strand.surface(target.name,project)
    if not out.get(strand.PLANE) and (strand.owner(out)!=target or out.get(strand.BINDING)!=original[1]):
        raise ToolError("Missing or changed target.")
    sculpt_masks.guard(project,target)
    if any(r!='face groups' for r in _remesh_risks(target.data)) or len(target.data.materials)>1:
        raise ToolError(BLOCK)
    old=target.data
    before=guard.history(project)
    changes=[]
    result=union(target,out)
    try:
        co,tris=sculpting.mesh_surface_arrays(result)
        sign=sculpting.surface_key(co,tris,tuple(target.matrix_world))
        if target.get("chisel_mask") and len(result.vertices)>project.MAX_MASK_VERTS:
            raise ToolError(hand.LIMIT)
        if body['action']=='preview':
            return dict(signature=sign,points=len(result.vertices),faces=len(result.polygons),
                        co=sculpting._b64(co),tris=sculpting._b64(tris),
                        matrix=[v for row in target.matrix_world for v in row])
        if sign!=body.get('signature'):
            raise ToolError(guard.STALE)
        with detach(project,[out]):
            target.data=result
            current=strand.surface(target.name,verified=target)
            # No automatic retargeting of a sibling. Verify its existing graph
            # has exactly the same sampled swept path on the new surface.
            import json
            import numpy as np
            for child in strand._outputs(target.name):
                g=json.loads(child[strand.GRAPH])
                a=strand._samples(g,*original[2:])
                b=strand._samples(g,original[2],*current[3:])
                if child[strand.BINDING]!=original[1] or a.shape!=b.shape or not np.allclose(a,b,rtol=0,atol=original[2]*1e-6):
                    raise ToolError(BLOCK)
                changes.append((child,child[strand.BINDING]))
                child[strand.BINDING]=current[1]
            step=hand.publish(project,target,checkpoint,"Merge strand: "+out.name,topology_change=True)
    except Exception:
        if not guard.publication_uncertain(project,before):
            target.data=old
            for child,key in changes: child[strand.BINDING]=key
        raise
    finally:
        if not result.users:
            bpy.data.meshes.remove(result)
    if not old.users:
        bpy.data.meshes.remove(old)
    return dict(version=step['id'],object=target.name)


def action(project,body):
    if body.get("version")!=project.state.get("active"):
        raise ToolError(guard.STALE)
    out = strand._select([o for o in bpy.context.scene.objects if o.get(strand.GRAPH)],body.get("strand"))
    if body.get("strandUid")!=out.session_uid:
        raise ToolError(guard.STALE)
    check_part(project,out)
    op=body["action"]
    if op in ("preview","merge"):
        target=sculpting.target(body.get("object"),project)
        if body.get("uid")!=target.session_uid:
            raise ToolError(guard.STALE)
        return merge(project,out,target,body)
    if op=="delete":
        with detach(project,[out]):
            step=checkpoint(project,"Delete strand: "+out.name,author="user",tool="viewer_delete",thumbnail=False)
    elif op=="rename":
        name=(body.get("name") or "").strip()
        if not name or len(name.encode())>60 or bpy.data.objects.get(name):
            raise ToolError("Choose a unique short name.")
        before=guard.history(project)
        orig=out.name
        had=strand.STRAND_ID in out
        out[strand.STRAND_ID]=strand._id(out)
        out.name=name
        try:
            step=checkpoint(project,"Rename strand: "+name,author="user",tool="viewer_strand",thumbnail=False)
        except Exception:
            if not guard.publication_uncertain(project,before):
                out.name=orig
                if not had: del out[strand.STRAND_ID]
            raise
    else:
        raise ToolError(guard.STALE)
    return dict(version=step['id'])
