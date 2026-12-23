# SPDX-License-Identifier: AGPL-3.0-or-later
"""One disposable protected-remesh preview per project, owned by Blender's main thread."""
import hashlib
import json
import uuid
from types import SimpleNamespace

import bmesh
import bpy

from . import sculpt_guard as guard, sculpt_masks as masks, sculpt_region_mesh as region
from . import sculpting, sculpt_strand
from .groom import native as hair, rebind
from .ops.base import ToolError
from .ops.owner import require_scene
from .ops.versions import checkpoint


def _source(project, body):
    if not project.user_lock or getattr(project, "_sculpt_uncertain", False):
        raise ToolError(guard.STALE)
    require_scene(project)
    obj = sculpting.target(body["object"], project)
    if (obj.mode != "OBJECT" or obj.data.users != 1 or obj.library or obj.data.library
            or obj.data.has_custom_normals or any(v.groups for v in obj.data.vertices)
            or sculpt_strand.snapshot(obj) is not None):
        raise ToolError(region.DATA)
    store = masks._read(project)
    part = masks._part(store, obj)
    resolution = int(body["resolution"])
    revision = guard.revision(project, obj, *sculpting.mesh_surface_arrays(obj.data))
    if (body.get("revision") != revision or body.get("generation") != store["generation"]
            or not 8 <= resolution <= 256):
        raise ToolError(guard.STALE)
    scope = region.scope(body, part)
    stamp = (obj.name, revision, resolution, guard.history(project),
             tuple(tuple(r) for r in obj.matrix_world), obj.get(masks.KEY),
             obj.data.get(masks.DATA), region.fingerprint(obj.data), scope, rebind.signature(obj),
             hashlib.sha256(json.dumps(store, sort_keys=True).encode()).digest())
    return obj, store, part, stamp


def cancel(project, ticket):
    cache = getattr(project, "_sculpt_preview", None)
    if cache and cache.ticket == ticket:
        project._sculpt_preview = None
        cache.bm.free()
    return {"cancelled": True}


def prepare(app, project, body):
    if app.project is not project:
        raise ToolError(guard.STALE)
    obj, _, part, stamp = _source(project, body)
    previous = getattr(project, "_sculpt_preview", None)
    if previous:
        cancel(project, previous.ticket)
    bound=hair.find(obj)
    if bound and body.get("changed"):
        raise ToolError("Groom: Zuerst Striche abschließen / Finish strokes first")
    previous_part=masks._part(masks._read(project),obj) if bound else None
    me = obj.data.copy()
    bm = None
    try:
        if body.get("changed"):
            delta = sculpting.checked_positions(project, obj, body["changed"])
            sculpting.write_positions(SimpleNamespace(data=me), delta)
        origins = [] if obj.get("chisel_mask") else None
        result = region.rebuild(me, part, stamp[2], body.get("localMask"), origins)
        if obj.get("chisel_mask") and len(me.vertices)>project.MAX_MASK_VERTS:
            from . import sculpt_handoff
            raise ToolError(sculpt_handoff.LIMIT)
        # BMesh flushes selection flags when loaded. Preserve precisely the
        # preview's two transient arrays; do not exempt any field from hashing.
        selection = {k: region.array(me.attributes[k]).ravel() if k in me.attributes else None
                     for k in (".select_vert", ".select_edge")}
        digest = region.fingerprint(me)
        bm = bmesh.new()
        bm.from_mesh(me)
        co, tris = sculpting.mesh_surface_arrays(me)
        ticket = uuid.uuid4().hex
        pack = sculpting._b64
        payload = dict(ticket=ticket, fixed=result["fixed"], count=len(me.vertices),
                       faces=len(me.polygons), verts=pack(co), tris=pack(tris),
                       flags=pack(result["flags"]), seam=pack(result["seam"]))
        if origins is not None:
            from . import sculpt_handoff
            payload["editMap"] = sculpt_handoff.correspondence(obj.data,me,origins)
        groom = rebind.prepare(obj,previous_part,me,part) if bound else None
        if groom:
            payload["groom"] = len(groom["tufts"])
        project._sculpt_preview = SimpleNamespace(ticket=ticket, bm=bm, stamp=stamp, groom=groom,
                                                   digest=digest, part=part, selection=selection)
        bm = None
        return payload
    finally:
        if bm is not None:
            bm.free()
        bpy.data.meshes.remove(me)


def _replace(path, raw):
    tmp = path.with_name(path.name + "." + uuid.uuid4().hex)
    try:
        tmp.write_bytes(raw)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def _publish(project, obj, work, store, part, updated, *, voxel=False, groom=None):
    base = obj.data
    old_name = base.name
    before = len(base.vertices)
    path = project.root / masks.FILE
    backup = None
    swap = None
    previous = guard.history(project)
    try:
        if part and part["masks"]:
            uid = obj[masks.KEY]
            store.setdefault("surfaces", {}).setdefault(uid, {})[part["mesh"]] = part
            work[masks.DATA] = uuid.uuid4().hex
            updated.update(mesh=work[masks.DATA], topology=masks.topology(work),
                           sourceMesh=part.get("sourceMesh", part["mesh"]))
            store["parts"][uid] = updated
            store["generation"] = uuid.uuid4().hex
            raw = path.read_bytes()
            _replace(path, json.dumps(store, separators=(",", ":")).encode())
            backup = raw
        if groom:
            from .groom.roots import Skin
            swap=hair.Swap(obj,groom,Skin(work,updated))
        obj.data = work
        base.name = "Chisel remesh backup"
        work.name = old_name
        action = "Voxel remesh" if voxel else "Remeshed free faces"
        label = f"{action}: {obj.name} ({len(work.vertices):,} points)"
        from . import sculpt_handoff
        save = checkpoint
        if voxel:
            from .sculpt_voxel import stage_checkpoint
            save = stage_checkpoint(checkpoint)
        meta = sculpt_handoff.publish(project, obj, save, label[:120], topology_change=True)
    except Exception as exc:
        if guard.publication_uncertain(project, previous):
            raise ToolError(guard.UNCERTAIN) from exc
        if swap: swap.rollback()
        obj.data = base
        work.name = "Chisel rejected preview"
        base.name = old_name
        if backup is not None:
            try:
                _replace(path, backup)
            except OSError as failure:
                project._sculpt_uncertain = True
                raise ToolError(guard.UNCERTAIN) from failure
        raise
    if swap: swap.finish()
    if not base.users:
        bpy.data.meshes.remove(base)
    return dict(version=meta["id"], object=obj.name, before=before, points=len(work.vertices))


def commit(project, name, body):
    cache = getattr(project, "_sculpt_preview", None)
    if not cache or cache.ticket != body.get("ticket"):
        raise ToolError(guard.STALE)
    work = None
    try:
        obj, store, part, stamp = _source(project, body)
        if stamp != cache.stamp or name != obj.name or "changed" in body:
            raise ToolError(guard.STALE)
        work = obj.data.copy()
        region.finish_mesh(cache.bm, work)
        for key, values in cache.selection.items():
            attr = work.attributes.get(key)
            if values is None:
                if attr is not None:
                    work.attributes.remove(attr)
            else:
                if attr is None:
                    attr = work.attributes.new(key, 'BOOLEAN', 'POINT' if key=='.select_vert' else 'EDGE')
                attr.data.foreach_set("value", values)
        if region.fingerprint(work) != cache.digest:
            raise ToolError(region.DATA)
        return _publish(project, obj, work, store, part, cache.part, groom=cache.groom)
    finally:
        cancel(project, cache.ticket)
        if work is not None and not work.users:
            bpy.data.meshes.remove(work)
