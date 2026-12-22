# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Project folder: checkpoints, annotations and live events. No bpy here."""

import json
import math
import os
import queue
import re
import threading
import uuid
import time
from datetime import datetime
from pathlib import Path

from .mask_bevel import checked_modifiers
from .mask_rules import checked_rules
from .mask_smooth import checked_smooth

VERSION_ID = re.compile(r"^v\d{4}$")
NOTE_ID = re.compile(r"^n\d{4}$")
REF_ID = re.compile(r"^r\d{4}$")
REF_VIEWS = ("front", "back", "side", "left", "top")


def default_root():
    return Path.home() / "Documents" / "Chisel" / "default"


class EventHub:
    """Fan-out for Server-Sent Events to the viewer."""

    def __init__(self):
        self._subscribers = []
        self._lock = threading.Lock()

    def subscribe(self):
        q = queue.Queue(maxsize=100)
        with self._lock:
            self._subscribers.append(q)
        return q

    def unsubscribe(self, q):
        with self._lock:
            if q in self._subscribers:
                self._subscribers.remove(q)

    def publish(self, event, data=None):
        message = (event, json.dumps(data or {}, ensure_ascii=False))
        with self._lock:
            for q in list(self._subscribers):
                try:
                    q.put_nowait(message)
                except queue.Full:
                    pass


PROJECT_FILE = ".chisel.json"
RESERVED = {"backends"}


HEX_COLOR = re.compile(r"^#[0-9A-Fa-f]{6}$")


def _object_rotation(q):
    # Blender (w,x,y,z). Store only a normalised object frame, never infer it
    # from face normals or from the current viewport.
    if not (isinstance(q, list) and len(q) == 4 and
            all(type(x) in (int, float) and -2 < x < 2 for x in q)):
        raise ValueError("Invalid object rotation.")
    length = math.hypot(*q)
    if abs(length - 1) > 1e-5:
        raise ValueError("Invalid object rotation.")
    return [x / length for x in q] if abs(length-1) > 1e-12 else list(q)


def _object_origin(point):
    if not (isinstance(point, list) and len(point) == 3 and all(
            type(c) in (int, float) and -1e12 < c < 1e12 and math.isfinite(c) for c in point)):
        raise ValueError("Invalid object origin.")
    return [round(float(c), 5) for c in point]


def _color(value):
    value = str(value or "").strip()
    if not HEX_COLOR.match(value):
        raise ValueError("Farbe als '#RRGGBB'")
    return value.upper()


def safe_project_name(name):
    clean = "".join(ch for ch in str(name or "").strip() if ch.isalnum() or ch in " -_").strip()
    if not clean or clean.lower() in RESERVED or len(clean) > 60:
        raise ValueError("Project name: 1-60 characters, only letters, digits, spaces, - and _")
    return clean


def list_projects(projects_root):
    root = Path(projects_root)
    found = []
    if root.is_dir():
        for folder in sorted(root.iterdir(), key=lambda f: f.name.lower()):
            state = folder / "state.json"
            if folder.is_dir() and state.is_file():
                try:
                    data = json.loads(state.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                versions = data.get("versions", [])
                found.append({"name": folder.name, "versions": len(versions), "active": data.get("active"),
                              "updated": versions[-1]["created"] if versions else None,
                              "label": versions[-1]["label"] if versions else None})
    return found


def remember_current(projects_root, name):
    try:
        (Path(projects_root) / PROJECT_FILE).write_text(json.dumps({"current": name}), encoding="utf-8")
    except OSError:
        pass
    from .project_shelf import touch  # here, not at the top: project_shelf imports this module
    touch(projects_root, name)


def last_current(projects_root):
    try:
        name = json.loads((Path(projects_root) / PROJECT_FILE).read_text(encoding="utf-8")).get("current")
    except (OSError, ValueError):
        return None
    return name if name and (Path(projects_root) / name / "state.json").is_file() else None


class Project:
    def __init__(self, root=None, events=None):
        self.root = Path(root) if root else default_root()
        self.name = self.root.name
        self.versions_dir = self.root / "versions"
        self.renders_dir = self.root / "renders"
        self.exports_dir = self.root / "exports"
        self.reference_scope = uuid.uuid4().hex  # cache namespace for project-local r0001, ...
        self.references_dir = self.root / "references"
        for folder in (self.versions_dir, self.renders_dir, self.exports_dir, self.references_dir):
            folder.mkdir(parents=True, exist_ok=True)
        self.state_file = self.root / "state.json"
        self.events = events or EventHub()
        self._lock = threading.RLock()
        self.user_lock = None  # {"since": ts} while the human edits (Full Mode)
        self.saved_fp = None  # fingerprint of the scene at the last step (ops/fingerprint.py): leaving Full Mode saves only changes
        self.state = self._load()
        self._join_undo = {}  # session only, like the viewer's object history

    # ------------------------------------------------------------ persistence
    def _load(self):
        if self.state_file.exists():
            try:
                data = json.loads(self.state_file.read_text(encoding="utf-8"))
                data.setdefault("versions", [])
                data.setdefault("annotations", [])
                data.setdefault("next_version", len(data["versions"]) + 1)
                data.setdefault("next_note", len(data["annotations"]) + 1)
                data.setdefault("references", [])
                data.setdefault("next_ref", len(data["references"]) + 1)
                data.setdefault("active", data["versions"][-1]["id"] if data["versions"] else None)
                return data
            except (OSError, ValueError):
                pass
        return {"versions": [], "annotations": [], "references": [], "next_version": 1, "next_note": 1,
                "next_ref": 1, "active": None}

    def _save(self):
        # An ambiguous publication can leave the in-memory index behind disk.
        # Do not replace the on-disk version list from that stale instance.
        if getattr(self, "_sculpt_uncertain", False):
            raise RuntimeError("Save status uncertain. Check Versions and reopen the project before continuing Sculpt.")
        tmp = self.state_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.state, indent=2, ensure_ascii=False), encoding="utf-8")
        for attempt in range(20):  # Windows refuses the swap while another program (indexer, virus scan,
            try:                   # a reader) has the file open for a moment: try again briefly, then give up
                os.replace(tmp, self.state_file)
                return
            except PermissionError:
                if attempt == 19:
                    raise
                time.sleep(0.05)

    # --------------------------------------------------------------- versions
    def reserve_version(self):
        with self._lock:
            vid = "v%04d" % self.state["next_version"]
            self.state["next_version"] += 1
            try:
                self._save()
            except Exception:
                self.state["next_version"] -= 1
                raise
        folder = self.versions_dir / vid
        folder.mkdir(parents=True, exist_ok=True)
        return vid, folder

    def add_version(self, meta):
        with self._lock:
            previous = self.state.get("active")
            meta.setdefault("parent", previous)
            self.state["versions"].append(meta)
            self.state["active"] = meta["id"]
            try:
                self._save()
            except Exception:
                self.state["versions"].pop()
                self.state["active"] = previous
                raise
        self.events.publish("version", {"id": meta["id"], "label": meta["label"], "author": meta["author"]})

    def set_active(self, vid):
        with self._lock:
            self.state["active"] = vid
            self._save()
        self.events.publish("active", {"id": vid})

    def version(self, vid):
        with self._lock:
            return next((v for v in self.state["versions"] if v["id"] == vid), None)

    def versions(self):
        with self._lock:
            return [dict(v) for v in self.state["versions"]]

    def version_file(self, vid, name):
        if not VERSION_ID.match(vid or "") or name not in ("model.glb", "edit.glb", "thumb.png", "scene.blend"):
            return None
        path = self.versions_dir / vid / name
        return path if path.is_file() else None

    # ------------------------------------------------------------ annotations
    def add_annotation(self, text, point=None, version=None, context=None):
        with self._lock:
            nid = "n%04d" % self.state["next_note"]
            self.state["next_note"] += 1
            note = {
                "id": nid,
                "text": text.strip()[:1000],
                "point": point,
                "version": version or self.state.get("active"),
                "context": context or {},
                "status": "open",
                "created": time.strftime("%Y-%m-%dT%H:%M:%S"),
            }
            self.state["annotations"].append(note)
            self._save()
        self.events.publish("annotation", {"id": nid})
        return note

    def resolve_annotation(self, nid, note_text=None):
        with self._lock:
            note = next((n for n in self.state["annotations"] if n["id"] == nid), None)
            if not note:
                return None
            note["status"] = "resolved"
            note["resolution"] = (note_text or "").strip()[:1000]
            note["resolved"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            self._save()
        self.events.publish("annotation", {"id": nid})
        return note

    def delete_annotation(self, nid):
        with self._lock:
            before = len(self.state["annotations"])
            self.state["annotations"] = [n for n in self.state["annotations"] if n["id"] != nid]
            changed = len(self.state["annotations"]) != before
            if changed:
                self._save()
        if changed:
            self.events.publish("annotation", {"id": nid})
        return changed

    def annotations(self, status="open"):
        with self._lock:
            notes = [dict(n) for n in self.state["annotations"]]
        return notes if status == "all" else [n for n in notes if n["status"] == status]

    # ---------------------------------------------------------------- folders
    # The person's own order of the model (Full Mode): setting an origin point creates a named folder; folders
    # nest (a subfolder always belongs to its parent) and each has its own origin, the centre the view turns about.
    DEFAULT_FOLDER_NAME = "neuer ordner"

    def folders(self):
        with self._lock:
            return [dict(f) for f in self.state.setdefault("folders", [])]

    def _check_folder_name(self, name, parent, skip=None):
        name = str(name or "").strip()
        if not name or name.lower() in (self.DEFAULT_FOLDER_NAME, "new folder"):
            raise ValueError("Please give it a name of its own (e.g. “Head”), “New folder” is not allowed.")
        if len(name) > 40:
            raise ValueError("The name is too long (at most 40 characters).")
        for f in self.state.setdefault("folders", []):
            if f["parent"] == parent and f["id"] != skip and f["name"].lower() == name.lower():
                raise ValueError(f"“{name}” already exists here.")
        return name

    def add_folder(self, name, origin, parent=None):
        if not (isinstance(origin, list) and len(origin) == 3 and all(isinstance(v, (int, float)) for v in origin)):
            raise ValueError("origin must be [x, y, z]")
        with self._lock:
            folders = self.state.setdefault("folders", [])
            if parent is not None and not any(f["id"] == parent for f in folders):
                raise ValueError("The parent folder no longer exists.")
            name = self._check_folder_name(name, parent)
            fid = "f%04d" % self.state.setdefault("next_folder", 1)
            self.state["next_folder"] += 1
            folder = {"id": fid, "name": name, "parent": parent, "origin": [round(float(v), 5) for v in origin],
                      "created": time.strftime("%Y-%m-%dT%H:%M:%S")}
            folders.append(folder)
            self._save()
        self.events.publish("folders", {"id": fid})
        return dict(folder)

    def rename_folder(self, fid, name):
        with self._lock:
            folder = next((f for f in self.state.setdefault("folders", []) if f["id"] == fid), None)
            if folder is None:
                return None
            folder["name"] = self._check_folder_name(name, folder["parent"], skip=fid)
            self._save()
        self.events.publish("folders", {"id": fid})
        return dict(folder)

    def delete_folder(self, fid):
        """the folder and everything below it; returns the removed ids"""
        with self._lock:
            folders = self.state.setdefault("folders", [])
            if not any(f["id"] == fid for f in folders):
                return []
            gone, todo = set(), [fid]
            while todo:
                cur = todo.pop()
                gone.add(cur)
                todo += [f["id"] for f in folders if f["parent"] == cur and f["id"] not in gone]
            if any(m.get('space') and m.get('face_groups') is not None and m['folder'] in gone
                   for m in self.masks()):
                raise ValueError("Move the mesh objects before removing their folder.")
            self.state["folders"] = [f for f in folders if f["id"] not in gone]
            self.state["masks"] = [m for m in self.state.setdefault("masks", []) if m["folder"] not in gone]
            self._save()
        self.events.publish("folders", {"deleted": sorted(gone)})
        return sorted(gone)

    # ------------------------------------------------------------------ masks
    # A mask is the person's own net lying on the original's surface (Full Mode part 2): vertices in Blender world
    # coordinates, faces as vertex-index lists (built from quads), and for mirrored editing the partner of every
    # vertex across the X = 0 plane (itself for points on the middle). Blender mirrors them as objects.
    MAX_MASK_VERTS = 20000

    def masks(self, folder=None):
        with self._lock:
            out = [dict(m) for m in self.state.setdefault("masks", [])]
        return [m for m in out if folder is None or m["folder"] == folder]

    def mask(self, mid):
        with self._lock:
            m = next((m for m in self.state.setdefault("masks", []) if m["id"] == mid), None)
            return dict(m) if m else None

    def _check_mask_name(self, name, folder, skip=None):
        name = str(name or "").strip()
        if not name:
            raise ValueError("The mask needs a name.")
        if len(name) > 40:
            raise ValueError("The name is too long (at most 40 characters).")
        for m in self.state.setdefault("masks", []):
            if m["folder"] == folder and m["id"] != skip and m["name"].lower() == name.lower():
                raise ValueError(f"“{name}” already exists in this folder.")
        return name

    @classmethod
    def _check_net(cls, verts, faces, mir):
        if not isinstance(verts, list) or len(verts) > cls.MAX_MASK_VERTS:
            raise ValueError("verts: Liste von [x, y, z]")
        clean_v = []
        for v in verts:
            if not (isinstance(v, list) and len(v) == 3 and all(isinstance(c, (int, float)) for c in v)):
                raise ValueError("verts: Liste von [x, y, z]")
            clean_v.append([round(float(c), 5) for c in v])
        n = len(clean_v)
        if not isinstance(faces, list):
            raise ValueError("faces: Liste von Eckpunkt-Listen")
        clean_f = []
        for f in faces:
            if not (isinstance(f, list) and 3 <= len(f) <= 64 and all(isinstance(i, int) and 0 <= i < n for i in f)
                    and len(set(f)) == len(f)):
                raise ValueError("faces: every face needs 3 to 64 different, valid points")
            clean_f.append(list(f))
        if mir is not None:
            if not (isinstance(mir, list) and len(mir) == n and all(isinstance(i, int) and 0 <= i < n for i in mir)):
                raise ValueError("mir: for every point the index of its mirror partner")
        return clean_v, clean_f, (list(mir) if mir is not None else None)

    @staticmethod
    def _check_rigid(rigid, planes, n):
        """rigid: per point the index of its plane, or -1 / None (on the form); planes: [{o: [x,y,z], n: [x,y,z]}].
        Nothing rigid -> (None, None)."""
        if rigid is None:
            return None, None
        if not (isinstance(planes, list) and all(
                isinstance(p, dict) and all(isinstance(p.get(k), list) and len(p[k]) == 3
                                            and all(isinstance(c, (int, float)) for c in p[k]) for k in ("o", "n"))
                for p in planes)):
            raise ValueError("planes: a list of {o: [x, y, z], n: [x, y, z]}")
        if not (isinstance(rigid, list) and len(rigid) == n and all(
                r is None or (isinstance(r, int) and -1 <= r < len(planes)) for r in rigid)):
            raise ValueError("rigid: for every point the index of its plane, or -1")
        rigid = [-1 if r is None else r for r in rigid]
        if all(r < 0 for r in rigid):
            return None, None
        return rigid, [{"o": [float(c) for c in p["o"]], "n": [float(c) for c in p["n"]]} for p in planes]

    @staticmethod
    def _cut_vertices(indices, n):
        if indices is None:
            return []
        if not isinstance(indices, list) or any(type(i) is not int or not 0 <= i < n for i in indices):
            raise ValueError("cut_verts: expected valid vertex indices")
        return sorted(set(indices))

    def add_mask(self, folder, name, color, verts, faces, mir=None, mirror=False, rigid=None, planes=None, cut_verts=None, form_rules=None, modifiers=None, smooth=None, space=False, face_groups=None, object_origin=None, object_rotation=None, wires=None):
        verts, faces, mir = self._check_net(verts, faces, mir)
        from .face_groups import checked_groups
        groups = checked_groups(face_groups, faces)
        # A free part has its own pivot, independent of its folder and image calibration.
        pivot = None
        if space and groups is not None and not mirror and verts:
            pivot = _object_origin(object_origin if object_origin is not None else
                                   [(min(axis) + max(axis)) / 2 for axis in zip(*verts)])
        rotation = _object_rotation(object_rotation) if pivot and object_rotation is not None else None
        smooth = checked_smooth(smooth, len(verts))
        modifiers = checked_modifiers(modifiers, faces)
        rigid, planes = self._check_rigid(rigid, planes, len(verts))
        cut_verts = self._cut_vertices(cut_verts, len(verts))
        rules = checked_rules(form_rules, faces)
        if wires:
            from .wire_edges import checked
            if not space or groups is None:
                raise ValueError("Loose edges require a free mesh.")
            wires = checked(wires, verts, faces)
        if not faces:
            raise ValueError("Eine neue Maske braucht mindestens ein Viereck.")
        with self._lock:
            if not any(f["id"] == folder for f in self.state.setdefault("folders", [])):
                raise ValueError("The folder no longer exists.")
            name = self._check_mask_name(name, folder)
            mid = "m%04d" % self.state.setdefault("next_mask", 1)
            self.state["next_mask"] += 1
            mask = {"id": mid, "folder": folder, "name": name, "color": _color(color), "mirror": bool(mirror),
                    "verts": verts, "faces": faces, "mir": mir, "created": time.strftime("%Y-%m-%dT%H:%M:%S")}
            if wires:
                mask["wires"] = wires
            if pivot is not None:
                mask["object_origin"] = pivot
                if rotation:
                    mask["object_rotation"] = rotation
            if groups is not None:
                mask["face_groups"] = groups
            if rules:
                mask["form_rules"] = rules
            if cut_verts:
                mask["cut_verts"] = cut_verts
            if modifiers:  # a copy keeps its bevels
                mask["modifiers"] = modifiers
            if smooth:  # and its binding "Glatt" (mask_smooth.py)
                mask["smooth"] = smooth
            if space is True:  # "Frei im Raum": no point lies on the model, the net keeps the shape
                mask["space"] = True
            if rigid is not None:  # a copy keeps its rigid faces
                mask["rigid"], mask["planes"] = rigid, planes
            self.state["masks"].append(mask)
            self._save()
        self.events.publish("masks", {"id": mid})
        return dict(mask)

    def update_mask(self, mid, changes, *, join_revisions=None, expected_revision=None):
        with self._lock:
            mask = next((m for m in self.state.setdefault("masks", []) if m["id"] == mid), None)
            if mask is None:
                return None
            if expected_revision is not None and expected_revision != mask.get("changed", mask.get("created")):
                raise ValueError("Mask revision changed. Reload the masks before saving.")
            if join_revisions is not None:
                masks = self.state["masks"]
                if (mid not in join_revisions or len(join_revisions) < 2 or
                        {m["id"]: m.get("changed", m.get("created")) for m in masks
                         if m["id"] in join_revisions} != join_revisions):
                    raise ValueError("The masks have changed. Reload before joining.")
            if (set(join_revisions or [mid]).intersection(getattr(self, "_strand_targets", ())) and
                    (join_revisions or changes.get("wires",mask.get("wires",[]))!=mask.get("wires",[]) or any(k in changes and changes[k]!=mask.get(k)
                                           for k in ("verts","faces","object_origin","object_rotation","modifiers")))):
                raise ValueError("Resolve attached strands before changing this Edit mesh.")
            # Applying an external plane must still refer to the part shown
            # in preview. Check it under the same lock as the target revision.
            if "mirror_reference" in changes:
                ref = changes["mirror_reference"]
                other = next((m for m in self.state["masks"] if isinstance(ref, dict)
                              and m["id"] == ref.get("id") and m["id"] != mid), None)
                if (not other or not other.get("space") or not other.get("object_origin")
                        or other.get("face_groups") is None or other.get("mirror")
                        or (other.get("changed") or other["created"]) != ref.get("revision")):
                    raise ValueError("Mirror reference changed. Check the preview again.")
            new = dict(mask)
            if "folder" in changes and changes["folder"] != mask["folder"]:  # M in the viewer: move to a folder
                if not any(f["id"] == changes["folder"] for f in self.state.setdefault("folders", [])):
                    raise ValueError("The folder no longer exists.")
                new["folder"] = changes["folder"]
            if "name" in changes or new["folder"] != mask["folder"]:
                new["name"] = self._check_mask_name(changes.get("name", mask["name"]), new["folder"], skip=mid)
            if "color" in changes:
                new["color"] = _color(changes["color"])
            if "mirror" in changes:
                new["mirror"] = bool(changes["mirror"])
            if "object_origin" in changes and "verts" in changes:
                if changes["object_origin"] is None:
                    new.pop("object_origin", None)
                elif mask.get("space") and mask.get("face_groups") is not None and not mask.get("mirror"):
                    new["object_origin"] = _object_origin(changes["object_origin"])
            if "verts" in changes and "object_rotation" in changes:
                if changes["object_rotation"] is None:
                    new.pop("object_rotation", None)
                elif new.get("object_origin") and mask.get("space") and mask.get("face_groups") is not None and not mask.get("mirror"):
                    new["object_rotation"] = _object_rotation(changes["object_rotation"])
            if "verts" in changes or "faces" in changes:
                new["verts"], new["faces"], new["mir"] = self._check_net(
                    changes.get("verts", mask["verts"]), changes.get("faces", mask["faces"]),
                    changes.get("mir", mask.get("mir")))
                if "form_rules" in changes or mask.get("form_rules"):
                    new["form_rules"] = checked_rules(changes.get("form_rules", mask.get("form_rules")), new["faces"])
                if "cut_verts" in changes or mask.get("cut_verts"):
                    new["cut_verts"] = self._cut_vertices(changes.get("cut_verts", mask.get("cut_verts")), len(new["verts"]))
                # rigid points (hard surface): each point's plane, or none; a net without them drops them
                rigid, planes = self._check_rigid(changes.get("rigid"), changes.get("planes"), len(new["verts"]))
                new.pop("rigid", None); new.pop("planes", None)
                if rigid is not None:
                    new["rigid"], new["planes"] = rigid, planes
            if "face_groups" in changes or ("faces" in changes and mask.get("face_groups") is not None):
                from .face_groups import checked_groups
                if "face_groups" not in changes and new["faces"] != mask["faces"]:
                    raise ValueError("Topology changes to grouped faces must provide face_groups.")
                groups = checked_groups(changes.get("face_groups", mask.get("face_groups")), new["faces"])
                if groups is None:
                    new.pop("face_groups", None)
                else:
                    new["face_groups"] = groups
            if "straight" in changes:  # the "Gerade" box: {angle (deg), dev (mm)} or off
                new.pop("straight", None)
                s = changes["straight"]
                if s is not None:
                    if not (isinstance(s, dict) and s.keys() <= {"angle", "dev"} and
                            all(isinstance(s.get(k), (int, float)) for k in ("angle", "dev")) and
                            0.5 <= s["angle"] <= 45 and 0.01 <= s["dev"] <= 5):
                        raise ValueError("straight: {angle: 0.5..45, dev: 0.01..5} or null")
                    new["straight"] = {"angle": float(s["angle"]), "dev": float(s["dev"])}
            if "space" in changes:  # "Frei im Raum" (viewer spacepanel.js)
                if not isinstance(changes["space"], bool):
                    raise ValueError("space: true or false")
                new.pop("space", None)
                if changes["space"]:
                    new["space"] = True
            if "smooth" in changes or ("verts" in changes and mask.get("smooth")):  # binding "Glatt" (mask_smooth.py)
                sm = changes.get("smooth", mask.get("smooth"))
                if "smooth" not in changes and sm:  # a net without the field keeps the points that still exist
                    sm = dict(sm, points=[i for i in sm["points"] if i < len(new["verts"])])
                new.pop("smooth", None)
                sm = checked_smooth(sm, len(new["verts"]))
                if sm:
                    new["smooth"] = sm
            if "modifiers" in changes or ("faces" in changes and mask.get("modifiers")):
                # bevel modifiers (mask_bevel.py): the cage stays sharp, they name its edges
                mods = checked_modifiers(changes.get("modifiers", mask.get("modifiers")), new["faces"])
                new.pop("modifiers", None)
                if mods:
                    new["modifiers"] = mods
            if "edit_guard" in changes or mask.get("edit_guard"):
                from .face_groups import checked_guard
                guard = checked_guard(new, changes.get("edit_guard", mask.get("edit_guard")))
                if guard:
                    new["edit_guard"] = guard
                else:
                    new.pop("edit_guard", None)
            if join_revisions and any(r.get("wires") and r["id"] in join_revisions for r in self.state["masks"]):
                raise ValueError("Cannot join meshes with loose edges.")
            if mask.get("wires") or "wires" in changes:
                from .wire_edges import checked
                if not mask.get("space") or new.get("face_groups") is None:
                    raise ValueError("Loose edges require a free mesh.")
                if mask.get("wires") and "wires" not in changes and ("verts" in changes or "faces" in changes):
                    raise ValueError("Missing loose edges. Reload before editing.")
                new["wires"] = checked(changes.get("wires",mask.get("wires")),new["verts"],new["faces"])
            if mask.get("space") and (join_revisions or new.get("wires",[])!=mask.get("wires",[]) or new["faces"] != mask["faces"] or len(new["verts"])!=len(mask["verts"])):
                # This code can run on the HTTP thread. Never read bpy here.
                file = self.root / "sculpt_masks.json"
                if file.exists():
                    parts = json.loads(file.read_text(encoding="utf8"))["parts"].values()
                    if any(p.get("editId") in (join_revisions or {mid}) and p["masks"] for p in parts):
                        raise ValueError("Topology locked by saved Sculpt masks. Use Sculpt Remesh or remove the masks first.")
                if mask.get("sculpt_attributes") or mid in getattr(self, "_attribute_meshes",set()):
                    raise ValueError("Cannot preserve Blender attributes across this Edit topology change.")
            if mask.get("sculpt_stamps") or mask.get("sculpt_precision"):
                new["sculpt_precision"] = True
                new.pop("sculpt_stamps",None)
                new.pop("sculpt_parent",None)
                if "verts" in changes and len(new["verts"])==len(mask["verts"]):
                    new["verts"] = [[float(c) for c in v] for v in changes["verts"]]
            # One atomic state-file replacement for the updated target and any joined sources.
            new["changed"] = datetime.now().isoformat(timespec="microseconds")
            masks = self.state["masks"]
            self.state["masks"] = [
                new if m["id"] == mid else m for m in masks
                if m["id"] == mid or join_revisions is None or m["id"] not in join_revisions
            ]
            try:
                self._save()
            except OSError:
                self.state["masks"] = masks
                raise
            if join_revisions is not None:
                # Updates replace records rather than mutating the previous geometry.
                before = [m for m in masks if m["id"] in join_revisions]
                self._join_undo[mid, new["changed"]] = (before, new)
                if len(self._join_undo) > 50:
                    self._join_undo.pop(next(iter(self._join_undo)))
        self.events.publish("masks", {"id": mid})
        return dict(new)

    def undo_join(self, mid, revision):
        """Restore all original IDs together, only while the joined result is intact."""
        with self._lock:
            masks = self.state["masks"]
            entry = self._join_undo.get((mid, revision))
            current = next((m for m in masks if m["id"] == mid), None)
            # Edit undo may have restored the same result under a newer timestamp.
            if not entry or not current or current != dict(entry[1], changed=current.get("changed")):
                raise ValueError("Joined mask has changed. Undo its edits first.")
            originals = entry[0]
            folders = {f["id"] for f in self.state["folders"]}
            ids = {m["id"] for m in masks if m["id"] != mid}
            for m in originals:
                if m["id"] in ids or m["folder"] not in folders:
                    raise ValueError("Cannot restore all joined masks in their original folders.")
                self._check_mask_name(m["name"], m["folder"], skip=mid)
            stamp = datetime.now().isoformat(timespec="microseconds")
            restored = [dict(m, changed=stamp) for m in originals]
            self.state["masks"] = [m for m in masks if m["id"] != mid] + restored
            try:
                self._save()
            except OSError:
                self.state["masks"] = masks
                raise
            del self._join_undo[mid, revision]
        self.events.publish("masks", {"id": mid})
        return {"masks": restored}

    def undo_starter(self, fid, mid=None, revision=None):
        """Discard one starter, or clean up its empty folder after failed creation."""
        with self._lock:
            folders, masks = self.state["folders"], self.state["masks"]
            folder = next((f for f in folders if f["id"] == fid and f["parent"] is None), None)
            if not folder:
                raise ValueError("The folder no longer exists.")
            if mid is not None:
                mask = next((m for m in masks if m["id"] == mid and m["folder"] == fid), None)
                if not mask or revision != (mask.get("changed") or mask["created"]):
                    raise ValueError("Mask revision changed. Reload the masks before saving.")
            empty = not any(m["folder"] == fid and m["id"] != mid for m in masks)
            remove_folder = empty and not any(f["parent"] == fid for f in folders)
            if mid is not None or remove_folder:
                self.state["masks"] = [m for m in masks if m["id"] != mid]
                self.state["folders"] = [f for f in folders if not (remove_folder and f["id"] == fid)]
                try:
                    self._save()
                except OSError:
                    self.state["masks"], self.state["folders"] = masks, folders
                    raise
        if mid is not None:
            self.events.publish("masks", {"deleted": mid})
        if remove_folder:
            self.events.publish("folders", {"deleted": [fid]})
        return {"mask_removed": mid, "folder_removed": remove_folder}

    def delete_mask(self, mid):
        with self._lock:
            masks = self.state.setdefault("masks", [])
            keep = [m for m in masks if m["id"] != mid]
            if len(keep) == len(masks):
                return False
            self.state["masks"] = keep
            self._save()
        self.events.publish("masks", {"deleted": mid})
        return True

    # ------------------------------------------------------------- references
    def reserve_reference(self):
        with self._lock:
            rid = "r%04d" % self.state["next_ref"]
            self.state["next_ref"] += 1
            self._save()
        return rid

    def add_reference(self, meta):
        with self._lock:
            self.state["references"].append(meta)
            self._save()
        self.events.publish("reference", {"id": meta["id"]})
        return meta

    def save_reference_layout(self, layout, revision, new):
        with self._lock:
            old = self.state.get("reference_layout", {})
            if old.get("revision", 0) != revision:
                raise RuntimeError("Reference layout changed. Reopen References.")
            refs = self.state["references"]
            ids = {r["id"] for r in refs + new}
            if any(s["id"] not in ids for s in layout["slots"].values()):
                raise RuntimeError("Reference removed. Reopen References.")
            layout["revision"] = revision + 1
            self.state.update(references=refs + new, reference_layout=layout)
            try:
                self._save()
            except Exception:
                self.state.update(references=refs, reference_layout=old)
                raise
        self.events.publish("reference", {"layout": layout["revision"]})

    def update_reference(self, rid, **fields):
        with self._lock:
            ref = next((r for r in self.state["references"] if r["id"] == rid), None)
            if ref:
                ref.update(fields)
                self._save()
        if ref:
            self.events.publish("reference", {"id": rid})
        return ref

    def remove_reference(self, rid):
        with self._lock:
            ref = next((r for r in self.state["references"] if r["id"] == rid), None)
            if ref:
                self.state["references"].remove(ref)
                layout = self.state.get("reference_layout", {})
                slots = {k: s for k, s in layout.get("slots", {}).items() if s["id"] != rid}
                if slots != layout.get("slots", {}):
                    self.state["reference_layout"] = dict(layout, slots=slots, revision=layout["revision"] + 1)
                self._save()
        if ref:
            for path in self.references_dir.glob(f"{rid}*"):
                try:
                    path.unlink()
                except OSError:
                    pass
            self.events.publish("reference", {"id": rid})
        return ref

    def reference(self, rid):
        with self._lock:
            ref = next((r for r in self.state["references"] if r["id"] == rid), None)
            return dict(ref) if ref else None

    def references(self):
        with self._lock:
            return [dict(r) for r in self.state["references"]]

    def reference_file(self, rid):
        if not REF_ID.match(rid or ""):
            return None
        path = self.references_dir / f"{rid}.png"
        return path if path.is_file() else None

    # ---------------------------------------------------- hidden in the viewer
    # The person can hide objects in the viewer's object list to look at the others. This changes nothing in
    # Blender; the agent sees the list in scene_inspect and may not change it.
    def hidden_objects(self):
        with self._lock:
            return list(self.state.get("viewer_hidden") or [])

    def set_hidden(self, names, hidden):
        if isinstance(names, str):
            names = [names]
        wanted = [str(n).strip()[:200] for n in names or [] if n and str(n).strip()][:500]
        if not wanted:
            raise ValueError("Object name missing")
        with self._lock:
            kept = [n for n in (self.state.get("viewer_hidden") or []) if n not in wanted]
            if hidden:
                kept.extend(wanted)
            self.state["viewer_hidden"] = kept
            self._save()
        self.events.publish("hidden", {"names": wanted, "hidden": bool(hidden)})
        return kept

    def forget_hidden(self, names):
        gone = set(names)
        with self._lock:
            before = self.state.get("viewer_hidden") or []
            self.state["viewer_hidden"] = [n for n in before if n not in gone]
            if len(self.state["viewer_hidden"]) != len(before):
                self._save()

    # ------------------------------------------------------------------- lock
    def set_user_lock(self, locked):
        self.user_lock = {"since": time.time()} if locked else None
        self.events.publish("lock", {"locked": bool(locked)})

    def snapshot(self):
        with self._lock:
            return {
                "versions": [dict(v) for v in self.state["versions"]],
                "annotations": [dict(n) for n in self.state["annotations"]],
                "references": [dict(r) for r in self.state["references"]],
                "reference_scope": self.reference_scope,
                "reference_layout": self.state.get("reference_layout", {}),
                "active": self.state.get("active"),
                "project": self.name,
                "locked": self.user_lock is not None,
                "root": str(self.root),
                "hidden": list(self.state.get("viewer_hidden") or []),
            }
