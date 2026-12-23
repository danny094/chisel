# SPDX-License-Identifier: AGPL-3.0-or-later
"""Project-local Sculpt protection. No scene checkpoint or position writes.
All mutations run on Blender's main thread. Never identify parts by display name alone.
"""
import base64
import hashlib
import json
import uuid

import bpy
import numpy as np

from .ops.base import ToolError
from .ops.owner import require_scene
from . import sculpt_guard

KEY = "chisel_sculpt_uuid"
DATA = "chisel_mask_mesh_uuid"
FILE = "sculpt_masks.json"
STALE = "Sculpt masks changed. Reopen Sculpt before continuing."
WRONG = "Mesh identity or topology changed. Saved masks cannot be matched safely."
BLOCK = "Saved Sculpt masks would be lost. Remove them first or use a separate mesh."


def _read(project):
    path = project.root / FILE
    if not path.exists():
        return {"generation": "", "parts": {}, "folders": {}}
    try:
        data = json.loads(path.read_text(encoding="utf8"))
        # Versions can restore an earlier vertex order. Resolve only by the
        # exact saved mesh identity; the topology check below still applies.
        variants = data.get("surfaces", {})
        if variants:
            for obj in bpy.context.scene.objects:
                uid = obj.get(KEY)
                if uid in variants and obj.type == "MESH":
                    part = data["parts"][uid]
                    key = obj.data.get(DATA)
                    if key in variants[uid] and key != part["mesh"]:
                        variants[uid][part["mesh"]] = part
                        data["parts"][uid] = variants[uid].pop(key)
        return data
    except (OSError, ValueError) as exc:
        raise ToolError("Cannot read saved Sculpt masks.") from exc


def topology(me):
    # Use stable polygon loops, not the tessellation of moving quads/n-gons.
    h = hashlib.sha256(str(len(me.vertices)).encode())
    for items, prop, width in ((me.edges, "vertices", 2), (me.loops, "vertex_index", 1),
                                (me.polygons, "loop_start", 1)):
        values = np.empty(len(items)*width, np.int32)
        items.foreach_get(prop, values)
        h.update(len(values).to_bytes(8, "little"))
        h.update(values)
    return h.hexdigest()


def _signature(obj):
    xyz = np.empty(len(obj.data.vertices)*3, np.float32)
    obj.data.vertices.foreach_get("co", xyz)
    return [obj.name, obj.data.name, topology(obj.data), hashlib.sha256(xyz).hexdigest()]


def restore_ids(project, version):
    """Only when reopening a known checkpoint predating the first mask save."""
    path = project.root / FILE
    if not path.exists() or not version:
        return
    for uid, part in _read(project)["parts"].items():
        if part["origin"] != version or any(o.get(KEY) == uid for o in bpy.data.objects):
            continue
        obj = bpy.data.objects.get(part["source"][0])
        if obj and obj.type == 'MESH' and not obj.get(KEY) and _signature(obj) == part["source"]:
            original = part.get("sourceMesh", part["mesh"])
            if obj.data.get(DATA, original) == original:
                obj[KEY] = uid
                obj.data[DATA] = original


def _part(store, obj):
    if obj.get("chisel_mask") and any(
            part.get("editId")==obj["chisel_mask"] and part["masks"] and uid!=obj.get(KEY)
            for uid,part in store["parts"].items()):
        raise ToolError(WRONG)
    uid = obj.get(KEY)
    if uid and sum(o.get(KEY) == uid for o in bpy.data.objects) != 1:
        raise ToolError(WRONG)
    part = store["parts"].get(uid)
    if part and part["masks"] and (part["mesh"] != obj.data.get(DATA) or
                                   part["topology"] != topology(obj.data)):
        raise ToolError(WRONG)
    return part


def guard(project, obj):
    part = _part(_read(project), obj)
    if part and part["masks"]:
        raise ToolError(BLOCK)


def _combined(part, count):
    """One protection field for this part. Selection and tint are independent."""
    result = None
    for row in part["masks"] if part else ():
        if not row["enabled"]:
            continue
        values = np.frombuffer(base64.b64decode(row["weights"], validate=True), np.uint8)
        if values.size != count or (values > 100).any():
            raise ToolError(WRONG)
        if result is None:
            result = values.copy()
        else:
            np.maximum(result, values, out=result)
    return result


def region_protection(project, obj):
    """MCP region operations compute displacement themselves, unlike viewer deltas."""
    from .sculpting import _native_mask
    native = _native_mask(obj.data)
    if not obj.get(KEY):
        return native
    if project is None:
        raise ToolError(WRONG)
    named = _combined(_part(_read(project), obj), len(obj.data.vertices))
    if named is None:
        return native
    weights = named.astype(np.float32) / 100
    return weights if native is None else np.maximum(weights, native)


def _key(weights):
    return hashlib.sha256(weights).hexdigest() if weights is not None else None


class ProtectedChange(ToolError):
    """Pending geometry differs from what was already drawn before locking."""


def _frozen(weights, idx, coords):
    if weights is None:
        return None
    locked = weights[idx] == 100
    if not locked.any():
        return None
    digest = hashlib.sha256(idx[locked])
    digest.update(coords[locked])
    return digest.digest()


def check_delta(project, obj, changed, idx, coords):
    # Fractional weights are applied once by the brush, never again on save.
    weights = _combined(_part(_read(project), obj), len(obj.data.vertices))
    frozen = _frozen(weights, idx, coords)
    if frozen is not None:
        allowed = getattr(project, "_sculpt_frozen", {}).get(obj.session_uid)
        if allowed != (changed.get("revision"), changed.get("prior"), frozen):
            raise ProtectedChange("Protected Sculpt points changed. Check the masks before saving.")
    touches_mask = weights is not None and weights[idx].any()
    if (touches_mask or "protectionKey" in changed) and changed.get("protectionKey") != _key(weights):
        raise ToolError(STALE)


def _meta(part):
    return dict(folder=part["folder"], active=part["active"],
                masks=[{k: v for k, v in m.items() if k != "weights"} for m in part["masks"]])


def describe(project, obj, store=None):
    store = _read(project) if store is None else store
    current = _part(store, obj)
    parts = {o.name: _meta(store["parts"][o[KEY]]) for o in bpy.context.scene.objects
             if o.get(KEY) in store["parts"]}
    active = next((m for m in current["masks"] if m["id"] == current["active"]), None) if current else None
    weights = _combined(current, len(obj.data.vertices))
    protected = base64.b64encode(weights).decode("ascii") if weights is not None else None
    return dict(protection=protected, protectionKey=_key(weights),
                generation=store["generation"], folders=store["folders"], parts=parts,
                weights=active["weights"] if active else None)


def _name(body):
    name = str(body.get("name") or "").strip()
    if not name or len(name) > 48 or not name.isprintable():
        raise ToolError("Enter a name (1–48 characters).")
    return name


def _folder(store, body):
    folders = store["folders"]
    key, op = body.get("id"), body["action"]
    parent = body.get("parent")
    if parent is not None and parent not in folders:
        raise ToolError(STALE)
    if op == "folder":
        key = uuid.uuid4().hex
    elif key not in folders:
        raise ToolError(STALE)
    else:
        parent = folders[key]["parent"]
    if op == "removeFolder":
        # Reparent rather than cascade. No mesh, mask or edit-folder deletion.
        for row in folders.values():
            if row["parent"] == key:
                row["parent"] = parent
        for p in store["parts"].values():
            if p["folder"] == key:
                p["folder"] = parent
        del folders[key]
        return
    name = _name(body)
    if any(i != key and f["parent"] == parent and f["name"].casefold() == name.casefold()
           for i, f in folders.items()):
        raise ToolError("That name is already in use.")
    folders[key] = dict(name=name, parent=parent)


def _edit(part, body, obj, folders):
    op, mid = body["action"], body.get("id")
    if op == "move":
        folder = body.get("folder")
        if folder is not None and folder not in folders:
            raise ToolError(STALE)
        part["folder"] = folder
        return
    masks = part["masks"]
    row = next((m for m in masks if m["id"] == mid), None)
    if op in ("save","delete") and mid:
        from .groom.native import load
        _, groom=load(obj)
        if any(t["mask"]==mid for t in groom["tufts"]):
            raise ToolError("Maske bindet Haare / Mask anchors groom")
    if op == "save":
        name = _name(body)
        if any(m is not row and m["name"].casefold() == name.casefold() for m in masks):
            raise ToolError("That name is already in use.")
        raw = base64.b64decode(body["weights"], validate=True)
        if len(raw) != len(obj.data.vertices) or max(raw, default=0) > 100 or not any(raw):
            raise ToolError("Paint a non-empty mask on the current mesh.")
        if not mid:
            row = dict(id=uuid.uuid4().hex, enabled=True, visible=True)
            masks.append(row)
        if not row:
            raise ToolError(STALE)
        row.update(name=name, weights=body["weights"])
        part["active"] = row["id"]
        part["topology"] = topology(obj.data)
        part["mesh"] = obj.data.get(DATA) or uuid.uuid4().hex
    elif not row:
        raise ToolError(STALE)
    elif op == "activate":
        part["active"] = mid
    elif op in ("enabled", "visible") and part["active"] == mid:
        row[op] = not row[op]
    elif op == "delete":
        masks.remove(row)
        if mid == part["active"]:
            part["active"] = masks[0]["id"] if masks else None
    else:
        raise ToolError(STALE)


def update(app, project, body):
    with project._lock:
        return _update(app, project, body)


def _update(app, project, body):
    from . import sculpting
    if app.project is not project or not project.user_lock or getattr(project, "_sculpt_uncertain", False):
        raise ToolError(STALE)
    require_scene(project)
    obj = sculpting.target(body["object"], project)
    store = _read(project)
    revision = sculpt_guard.revision(project, obj, *sculpting.mesh_surface_arrays(obj.data))
    if body.get("revision") != revision or store["generation"] != body.get("generation"):
        raise ToolError(STALE)
    part = _part(store, obj)
    # A new lock must allow an already drawn stroke. Validate pending positions
    # under the OLD locks, and remember only a digest of the newly frozen subset.
    # No position or history writes in this endpoint.
    locking = body["action"] in ("save", "enabled", "delete")
    pending = body.get("pending") if locking else None
    if pending:
        try:
            idx, coords = sculpting.checked_positions(project, obj, pending)
        except ProtectedChange:
            # Undo can rewind past the protected snapshot. Still allow an explicit
            # unlock, without authorizing new positions under any remaining lock.
            unlock = body["action"] == "enabled" and part and any(
                m["id"] == body.get("id") and m["enabled"] for m in part["masks"])
            if not unlock and body["action"] != "delete":
                raise
            pending = None
    old_id, old_mesh = obj.get(KEY), obj.data.get(DATA)
    uid = old_id or uuid.uuid4().hex
    if body["action"] in ("folder", "renameFolder", "removeFolder"):
        _folder(store, body)
    else:
        if not part:
            part = store["parts"][uid] = dict(folder=None, masks=[], active=None,
                origin=project.state.get("active"), source=_signature(obj),
                mesh=old_mesh or uuid.uuid4().hex)
        if obj.get("chisel_mask"):
            part["editId"] = obj["chisel_mask"]
        _edit(part, body, obj, store["folders"])
    store["generation"] = uuid.uuid4().hex
    tmp = project.root / (FILE + "." + store["generation"])
    try:
        if part and not old_id:
            obj[KEY] = uid
        if part and not old_mesh:
            obj.data[DATA] = part["mesh"]
        result = describe(project, obj, store)
        if pending:
            frozen = _frozen(_combined(part, len(obj.data.vertices)), idx, coords)
            if frozen is not None:
                result["prior"] = uuid.uuid4().hex
        tmp.write_text(json.dumps(store, separators=(",", ":")), encoding="utf8")
        tmp.replace(project.root / FILE)
    except Exception:
        if not old_id and KEY in obj:
            del obj[KEY]
        if not old_mesh and DATA in obj.data:
            del obj.data[DATA]
        tmp.unlink(missing_ok=True)
        raise
    if locking:
        if not hasattr(project, "_sculpt_frozen"):
            project._sculpt_frozen = {}
        if pending and frozen is not None:
            project._sculpt_frozen[obj.session_uid] = (revision, result["prior"], frozen)
        else:
            project._sculpt_frozen.pop(obj.session_uid, None)
    return result
