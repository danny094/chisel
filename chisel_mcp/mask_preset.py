# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""An edited polygon part and its new objects share one project-file commit."""
from copy import copy
from datetime import datetime
from math import isfinite
from secrets import token_hex

from .project import EventHub


def _revision(mask):
    return mask.get("changed") or mask["created"]


def _geometry(data):
    if not isinstance(data, dict) or not all(isinstance(data.get(k), list) for k in
                                             ("verts", "faces", "mir", "face_groups")):
        raise ValueError("Missing preset geometry.")
    if not data["faces"] or not all(isinstance(v, list) and len(v) == 3 and
                                    all(isinstance(x, (int, float)) and isfinite(x) for x in v)
                                    for v in data["verts"]):
        raise ValueError("Invalid preset geometry.")
    return {k: data[k] for k in ("verts", "faces", "mir", "face_groups", "form_rules") if k in data}


def _patch_modifiers(target, patch, keep):
    """A screw patch compacts old points before appending the aperture."""
    old = target["verts"]
    if (not isinstance(keep, list) or not keep or len(keep) > len(patch["verts"])
            or any(type(i) is not int or not 0 <= i < len(old) for i in keep)
            or keep != sorted(set(keep))
            or any([round(c, 5) for c in patch["verts"][j]] != old[i] for j, i in enumerate(keep))):
        raise ValueError("The original vertices of the patch could not be verified.")
    index = {v: i for i, v in enumerate(keep)}
    edges = {tuple(sorted((a, f[k-1]))) for f in patch["faces"] for k, a in enumerate(f)}
    out = []
    for mod in target["modifiers"]:
        mapped = [[index[a], index[b]] for a, b in mod["edges"]
                  if a in index and b in index and (index[a], index[b]) in edges]
        if mapped:
            out.append(dict(mod, edges=mapped))
    return out


def _stage(project, target, request):
    parts = request.get("parts")
    if "group" not in request and (not isinstance(parts, list) or not 1 <= len(parts) <= 16):
        raise ValueError("Expected one to sixteen screws.")
    # update_mask replaces records. Isolate the list and counter while reusing
    # the ordinary mask validators, without intermediate saves or SSE events.
    draft = copy(project)
    draft.state = dict(project.state, masks=list(project.state["masks"]))
    draft.events = EventHub()
    draft._save = lambda: None
    if "group" in request:
        from .mask_separate import separate_group
        return separate_group(draft, target, request)
    patch = _geometry(request.get("patch"))
    if target.get("modifiers"):
        draft._check_net(patch["verts"], patch["faces"], patch["mir"])
        patch["modifiers"] = _patch_modifiers(target, patch, request.get("keep"))
    new = draft.update_mask(target["id"], patch,
                            expected_revision=request["revision"])
    added = []
    names = {m["name"].casefold() for m in draft.state["masks"] if m["folder"] == target["folder"]}
    prefix = "Screw" if request.get("language") == "en" else "Schraube"
    i = 1
    for part in parts:
        while f"{prefix} {i}".casefold() in names:
            i += 1
        name = f"{prefix} {i}"
        names.add(name.casefold())
        added.append(draft.add_mask(target["folder"], name, "#DBA46C", space=True, **_geometry(part)))
    return new, added, draft.state["next_mask"]


def _same(a, b):
    # Ordinary edits can normalize absent optional properties on the way back.
    def normalized(mask):
        data = {k: v for k, v in mask.items() if k != "changed" and v is not None}
        if not data.get("cut_verts"):
            data.pop("cut_verts", None)
        if not data.get("mirror") and data.get("mir") == list(range(len(data["verts"]))):
            data.pop("mir")
        return data
    return normalized(a) == normalized(b)


def replace_patch(project, body):
    if not isinstance(body, dict) or not all(isinstance(body.get(k), str) for k in ("target", "revision")):
        raise ValueError("Expected a mask and revision.")
    mid = body["target"]
    conflict = "Mask or related part changed. Reload before continuing."
    with project._lock:
        state = project.state
        masks = {m["id"]: m for m in state.get("masks", [])}
        target = masks.get(mid)
        if (not target or _revision(target) != body["revision"] or not target.get("space")
                or target.get("face_groups") is None or any(target.get(k) for k in
                    ("mirror", "rigid", "smooth")) or
                ("group" not in body and "step" not in body and
                 (target.get("straight") or target.get("cut_verts")))):
            raise ValueError(conflict)
        history = project.__dict__.setdefault("_preset_steps", {})
        undo = False
        token = body.get("step")
        counter = state.get("next_mask", 1)
        if token is None:
            new, parts, counter = _stage(project, target, body)
        else:
            record = history.get(token) if isinstance(token, str) else None
            if not record or not _same(target, record[0]):
                raise ValueError(conflict)
            _, previous, parts, undo = record
            new = dict(previous, changed=datetime.now().isoformat(timespec="microseconds"))
            for part in parts:
                if undo:
                    if masks.get(part["id"]) != part:
                        raise ValueError(conflict)
                else:
                    if part["id"] in masks:
                        raise ValueError(conflict)
                    project._check_mask_name(part["name"], part["folder"])
            if not undo:
                parts = [dict(p, changed=new["changed"]) for p in parts]
        removed = [p["id"] for p in parts] if undo else []
        added = [] if undo else parts
        masks[mid] = new
        for key in removed:
            del masks[key]
        committed = list(masks.values()) + added
        old_counter = state.get("next_mask")
        old_masks = state["masks"]
        state.update(masks=committed, next_mask=counter)
        try:
            project._save()
        except Exception:
            state["masks"] = old_masks
            if old_counter is None:
                state.pop("next_mask", None)
            else:
                state["next_mask"] = old_counter
            raise
        history.pop(token, None)
        step = token_hex(16)
        history[step] = (new, target, parts, not undo)
        if len(history) > 50:
            history.pop(next(iter(history)))
    project.events.publish("masks", {"id": mid})
    return {"mask": new, "added": added, "removed": removed, "step": step}
