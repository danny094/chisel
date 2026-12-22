# SPDX-License-Identifier: AGPL-3.0-or-later
"""Viewer-only, project-local clipboard. Browser supplies selection IDs, never a file path."""
from copy import deepcopy
from datetime import datetime
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import bpy
from . import mask_objects, sculpt_guard as guard, sculpt_handoff as hand, sculpt_masks as masks
from . import sculpt_strand, sculpt_transform
from .ops.base import ToolError
from .ops.owner import require_scene
from .ops.versions import checkpoint
from .strand_actions import check_part, detach


def uid():
    return uuid4().hex


def resolve(project, ref):
    mid = ref.get("id")
    candidates = [o for o in bpy.context.scene.objects if
                  (o.get("chisel_mask") == mid if mid else o.name == ref.get("name"))]
    if len(candidates) != 1:
        raise ToolError(guard.STALE)
    obj = candidates[0]
    if not obj.visible_get() or obj.get(sculpt_strand.GRAPH) or obj.type != "MESH":
        raise ToolError("clip-bound")
    if ref.get("uid") is not None and str(obj.session_uid) != str(ref["uid"]):
        raise ToolError(guard.STALE)
    if obj.data.shape_keys or obj.modifiers or obj.parent:
        raise ToolError("clip-bound")
    check_part(project, obj)
    if obj.data.animation_data or obj.rigid_body or obj.instance_type != 'NONE':
        raise ToolError("clip-bound")
    row = hand.validate(project, obj) if mask_objects.is_mask(obj) else None
    if row and mid and ref.get("stamp") != (row.get("changed") or row["created"]):
        raise ToolError(guard.STALE)
    return obj, row


def edit_target(project, ref):
    obj, row = resolve(project, ref)
    if not row or hand.sensitive(obj.data) or row.get("sculpt_attributes") or row.get("source_signature"):
        raise ToolError("clip-data")
    masks.guard(project, obj)
    # Edit saves have no UV corners or per-face material slot indices.
    if (any(e.use_seam or e.use_edge_sharp for e in obj.data.edges)
            or any(p.material_index or p.use_smooth for p in obj.data.polygons)
            or sculpt_strand._outputs(obj.name) or row.get("straight")
            or any(round(x,5) != x for v in row["verts"] for x in v)):
        raise ToolError("clip-data")
    return obj, row


def copy_edit(project, body):
    kind = body["kind"]
    obj, row = edit_target(project, body["target"])
    ids = list(dict.fromkeys(body["indices"]))
    domain = row["faces"] if kind == "f" else row["verts"]
    if not ids:
        raise ToolError("clip-empty")
    edges = []
    if kind == "e":
        pairs = [sorted(e.vertices) for e in obj.data.edges]
        existing = {f"{a},{b}": (a,b) for a,b in pairs}
        if any(key not in existing for key in ids):
            raise ToolError("clip-data")
        edges = [existing[key] for key in ids]
    elif kind not in ("v", "f") or any(type(i) is not int or not 0 <= i < len(domain) for i in ids):
        raise ToolError("clip-empty")
    faces = [row["faces"][i] for i in ids] if kind == "f" else []
    verts = list(dict.fromkeys(i for f in (faces or edges) for i in f)) if faces or edges else ids
    local = {v:i for i,v in enumerate(verts)}
    return dict(mid=row["id"], owner=obj.session_uid, verts=[row["verts"][i][:] for i in verts],
                faces=[[local[v] for v in face] for face in faces],
                wires=sorted(sorted((local[a],local[b])) for a,b in edges),
                groups=[row["face_groups"][i] for i in ids] if faces else [])


def paste_edit(project, body, clip):
    if body["target"]["id"] != clip["mid"]:
        raise ToolError("clip-target")
    obj, row = edit_target(project, body["target"])
    if obj.session_uid != clip["owner"]:
        raise ToolError(guard.STALE)
    n = len(row["verts"])
    count = n + len(clip["verts"])
    if count > project.MAX_MASK_VERTS:
        raise ToolError(hand.LIMIT)
    changes = dict(verts=row["verts"] + clip["verts"], mir=(row.get("mir") or list(range(n))) + list(range(n,count)),
                   wires=row.get("wires",[]) + [[n+a,n+b] for a,b in clip["wires"]],
                   faces=row["faces"] + [[n+i for i in f] for f in clip["faces"]],
                   face_groups=row["face_groups"] + clip["groups"])
    if row.get("form_rules"):
        changes["form_rules"] = dict(row["form_rules"], free=list(range(len(changes["faces"]))))
    old = obj.data
    me = mask_objects._mesh({**row, **changes})
    try:
        for mat in old.materials:
            me.materials.append(mat)
        obj.data = me
        saved = project.update_mask(row["id"], changes, expected_revision=body["target"]["stamp"])
    except Exception:
        obj.data = old
        bpy.data.meshes.remove(me)
        raise
    obj["chisel_stamp"] = hand.stamp(saved)
    if not old.users:
        bpy.data.meshes.remove(old)
    return dict(row=saved)


def copy_objects(project, body):
    refs = body["refs"]
    if not refs or (body["mode"] == "sculpt" and len(refs) != 1):
        raise ToolError("clip-empty")
    store = masks._read(project)
    objects, entries = set(), []
    for ref in refs:
        obj, row = resolve(project, ref)
        if obj in objects or len(obj.users_collection)!=1 or obj.users_collection[0].library:
            raise ToolError("clip-bound")
        if body["mode"] == "object" and not row and not sculpt_transform._standalone(project,obj):
            raise ToolError("clip-bound")
        if body.get("revision"):
            from .sculpting import mesh_surface_arrays
            if guard.revision(project, obj, *mesh_surface_arrays(obj.data)) != body["revision"]:
                raise ToolError(guard.STALE)
        part = masks._part(store, obj)
        if part:
            masks._combined(part, len(obj.data.vertices))
        objects.add(obj)
        entries.append((obj.name, obj.users_collection[0], deepcopy(row), deepcopy(part)))
    tmp = TemporaryDirectory(prefix="chisel-copy-")
    path = Path(tmp.name) / "selection.blend"
    bpy.data.libraries.write(str(path), objects, fake_user=False)
    return dict(tmp=tmp, path=path, entries=entries)


def clone_part(store, obj, part, mid):
    obj[masks.KEY] = key = uid()
    obj.data[masks.DATA] = data = uid()
    if not part:
        return
    part = deepcopy(part)
    if part.get("folder") not in store["folders"]:
        part["folder"] = None
    if mid:
        part["editId"] = mid
    else:
        part.pop("editId", None)
    part.update(mesh=data, origin=None, source=masks._signature(obj))
    if part["masks"] and part["topology"] != masks.topology(obj.data):
        raise ToolError("clip-data")
    for item in part["masks"]:
        old = item["id"]
        item["id"] = uid()
        if part["active"] == old:
            part["active"] = item["id"]
    store["parts"][key] = part


def register(project, obj, original):
    if not original:
        obj["chisel_sculpt_part"] = True
        return None
    row = deepcopy(original)
    if not any(f["id"] == row["folder"] for f in project.folders()):
        raise ToolError(guard.STALE)
    for k in ("changed","source_signature","source_stamp","source_version","source_rotation",
              "source_pivot","sculpt_stamps","sculpt_parent"):
        row.pop(k,None)
    mid = "m%04d" % project.state["next_mask"]
    if len(mid)!=5 or project.mask(mid):
        raise ToolError(guard.STALE)
    project.state["next_mask"] += 1
    row.update(name=project._check_mask_name(obj.name, row["folder"]), id=mid,
               created=datetime.now().isoformat(timespec="microseconds"))
    if hand.sensitive(obj.data):
        row["sculpt_attributes"] = True
    obj["chisel_mask"] = mid
    obj["chisel_stamp"] = hand.stamp(row)
    project.state["masks"].append(row)
    return mid


def write_store(path, data):
    tmp = path.with_name(path.name + "." + uid())
    try:
        tmp.write_bytes(data)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def paste_objects(project, clip):
    state = project.state
    path = project.root / masks.FILE
    previous = path.read_bytes() if path.exists() else None
    store = masks._read(project)
    before = guard.history(project)
    rows = state.get("masks", [])
    counter = state.get("next_mask", 1)
    state.update(masks=rows[:], next_mask=counter)
    entries = clip["entries"]
    prior = set(bpy.data.user_map())
    result = []
    imported = set()
    try:
        try:
            with bpy.data.libraries.load(str(clip["path"]), link=False) as (_, dest):
                dest.objects = [name for name,*_ in entries]
        finally:
            imported = set(bpy.data.user_map()) - prior
        if len(dest.objects)!=len(entries) or not all(dest.objects):
            raise ToolError("clip-data")
        for obj, (name, coll, row, part) in zip(dest.objects, entries):
            if obj not in imported or obj.data not in imported or obj.data.users != 1:
                raise ToolError("clip-data")
            if coll != bpy.context.scene.collection and coll not in list(bpy.context.scene.collection.children_recursive):
                raise ToolError(guard.STALE)
            if len(obj.name)>40:
                obj.name = name[:30]
            coll.objects.link(obj)
            mid = register(project,obj,row)
            clone_part(store,obj,part,mid)
            result.append(dict(name=obj.name,id=mid,uid=str(obj.session_uid)))
        bpy.context.view_layer.update()
        if any(part for _,_,_,part in entries):
            store["generation"] = uid()
            write_store(path, json.dumps(store,separators=(",",":")).encode())
        meta = checkpoint(project,"Paste",author="user",tool="viewer_clipboard",thumbnail=False)
    except Exception:
        if not guard.publication_uncertain(project,before):
            state.update(masks=rows,next_mask=counter)
            if imported:
                bpy.data.batch_remove(ids=imported)
            try:
                if previous is None:
                    path.unlink(missing_ok=True)
                else:
                    write_store(path,previous)
                project._save()
            except OSError:
                project._sculpt_uncertain=True
                raise ToolError(guard.UNCERTAIN)
        raise
    key = uid()
    undo = project.__dict__.setdefault("_clipboard_undo",{})
    undo[key] = result
    if len(undo)>50:
        undo.pop(next(iter(undo)))
    project.events.publish("masks",{})
    return dict(version=meta["id"],items=result,undo=key)


def undo_objects(project, key):
    undo = getattr(project,"_clipboard_undo",{})
    if key not in undo:
        raise ToolError(guard.STALE)
    objects, removed = [], {}
    for item in undo[key]:
        obj = bpy.context.scene.objects.get(item["name"])
        if (not obj or str(obj.session_uid)!=item["uid"] or obj.get("chisel_mask")!=item["id"]
                or sculpt_strand._outputs(obj.name)):
            raise ToolError(guard.STALE)
        check_part(project,obj)
        objects.append(obj)
        if item["id"]:
            row = hand.validate(project,obj)
            removed[row["id"]] = dict(row=row,folder=next(f for f in project.folders() if f["id"]==row["folder"]))
    old = project.masks()
    trash = project.state.get("removed_edit",{})
    before = guard.history(project)
    with detach(project,objects):
        try:
            project.state.update(masks=[r for r in old if r["id"] not in removed],removed_edit={**trash,**removed})
            meta=checkpoint(project,"Undo paste",author="user",tool="viewer_clipboard",thumbnail=False)
        except Exception:
            if not guard.publication_uncertain(project,before):
                project.state.update(masks=old,removed_edit=trash)
                project._save()
            raise
    del undo[key]
    project.events.publish("masks",{})
    return dict(version=meta["id"])


def command(app, project, body):
    with project._lock:
        require_scene(project)
        mode, op = body.get("mode"), body.get("action")
        if (app.project is not project or project.reference_scope!=body.get("scope")
                or not project.user_lock or getattr(project,"_sculpt_uncertain",False)
                or project.state.get("active")!=body.get("version") or bpy.context.mode!="OBJECT"
                or mode not in ("edit","object","sculpt")):
            raise ToolError(guard.STALE)
        if op=="undo":
            return undo_objects(project,body["key"])
        if op=="copy":
            clip = copy_edit(project,body) if mode=="edit" else copy_objects(project,body)
            project._clipboard = dict(clip,key=uid(),mode=mode)
            return dict(key=project._clipboard["key"])
        clip = getattr(project,"_clipboard",None)
        if op!="paste" or not clip or clip["key"]!=body.get("key") or clip["mode"]!=mode:
            raise ToolError("clip-empty")
        return paste_edit(project,body,clip) if mode=="edit" else paste_objects(project,clip)
