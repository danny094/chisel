# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Full Mode folders and masks as real Blender data (runs on Blender's main thread).

Folders become collections under one root collection, masks become mesh objects inside them, so the Outliner
shows the same tree as the viewer. The project's state.json is the source of truth: every sync makes Blender
match it (create, update, rename, remove), so it is safe to call after any change and after a version restore.
Mask objects carry `chisel_mask`. Saved previews include visible ones. Full mode draws live masks
separately, so its reference export and agent model queries exclude them.
"""

import contextlib
import json

import bpy

ROOT_NAME = "Chisel Ordner"
FOLDER_KEY = "chisel_folder"
MASK_KEY = "chisel_mask"


def sync_failure(error):
    return f"Projektstand in Chisel gespeichert. Blender-Synchronisierung fehlgeschlagen. {error}"


def is_mask(obj):
    return obj is not None and MASK_KEY in obj.keys()


def _root_collection(create=True):
    scene_root = bpy.context.scene.collection
    for coll in bpy.data.collections:
        if coll.get(FOLDER_KEY) == "__root__":
            if coll.name not in scene_root.children:
                scene_root.children.link(coll)
            return coll
    if not create:
        return None
    coll = bpy.data.collections.new(ROOT_NAME)
    coll[FOLDER_KEY] = "__root__"
    scene_root.children.link(coll)
    return coll


def _material(color):
    name = f"Chisel Maske {color}"
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        rgb = tuple(int(color[i:i + 2], 16) / 255 for i in (1, 3, 5))
        mat.diffuse_color = (*rgb, 0.55)  # viewport (Solid) colour, see-through
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf is not None:
            bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
            bsdf.inputs["Alpha"].default_value = 0.55
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
        elif hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
    return mat


def _mesh(mask):
    # Project vertices stay world-space. Store the offset exactly once in Blender.
    pivot = mask.get("object_origin", (0, 0, 0))
    local = [tuple(c - a for c, a in zip(v, pivot)) for v in mask["verts"]]
    if mask.get("object_rotation"):
        from mathutils import Quaternion, Vector
        inverse = Quaternion(mask["object_rotation"]).inverted()
        local = [inverse @ Vector(p) for p in local]
    mesh = bpy.data.meshes.new(mask["name"])
    try:
        from . import wire_edges
        mesh.from_pydata(local, mask.get("wires", []), mask["faces"])
        if wire_edges.read(mesh) != mask.get("wires", []):
            raise ValueError("Loose edges changed during mesh construction.")
        if mesh.validate(clean_customdata=False):
            raise ValueError("Blender würde die Polygontopologie ändern.")
        from .face_groups import write_groups
        write_groups(mesh, mask.get("face_groups"))
        mesh.update()
        return mesh
    except Exception:
        bpy.data.meshes.remove(mesh)
        raise


def sync(project, group_update=None):
    """make Blender's collections and mask objects match the project; returns a short count"""
    folders = {f["id"]: f for f in project.folders()}
    from .sculpt_catalog import reconnect, remember_bindings
    reconnect(project,project.state.get('active'))
    remember_bindings(project)
    from . import wire_edges
    wire_edges.observe(project,sync=True)
    masks = {m["id"]: m for m in project.masks()}
    root = _root_collection(create=bool(folders))
    if root is None:
        return {"folders": 0, "masks": 0}

    colls = {}
    for coll in list(bpy.data.collections):
        fid = coll.get(FOLDER_KEY)
        if fid and fid != "__root__":
            if fid in folders and fid not in colls:
                colls[fid] = coll
            else:
                for obj in list(coll.objects):
                    if is_mask(obj):
                        _remove_object(obj)
                bpy.data.collections.remove(coll)

    def ensure(fid):
        if fid in colls and colls[fid].get("_seen"):
            return colls[fid]
        f = folders[fid]
        parent = ensure(f["parent"]) if f["parent"] in folders else root
        coll = colls.get(fid)
        if coll is None:
            coll = bpy.data.collections.new(f["name"])
            coll[FOLDER_KEY] = fid
            colls[fid] = coll
        if coll.name != f["name"] and not coll.name.startswith(f["name"] + "."):
            coll.name = f["name"]
        for other in list(bpy.data.collections) + [bpy.context.scene.collection]:
            if other is not parent and coll.name in other.children:
                other.children.unlink(coll)
        if coll.name not in parent.children:
            parent.children.link(coll)
        coll["_seen"] = 1
        return coll

    for fid in folders:
        ensure(fid)
    for coll in colls.values():
        if "_seen" in coll.keys():
            del coll["_seen"]

    present = {}
    for obj in list(bpy.data.objects):
        mid = obj.get(MASK_KEY)
        if mid is None:
            continue
        if mid in masks and mid not in present:
            present[mid] = obj
        else:
            _remove_object(obj)

    for mid, mask in masks.items():
        coll = colls.get(mask["folder"])
        if coll is None:
            continue
        obj = present.get(mid)
        stamp = f'{len(mask["verts"])}:{len(mask["faces"])}:{mask.get("changed") or mask["created"]}'
        # Attribute-only update for an exact revision pair, never rebuild a mesh for a group edit.
        if (group_update and obj is not None and mid == group_update[0] and
                mask.get("changed") == group_update[2] and mask.get("face_groups") is not None and
                obj.get("chisel_stamp") == f'{len(mask["verts"])}:{len(mask["faces"])}:{group_update[1]}'):
            from .face_groups import GROUP_ATTR
            attr = obj.data.attributes.get(GROUP_ATTR)
            if not attr or attr.domain != 'FACE' or attr.data_type != 'INT' or len(attr.data) != len(mask["faces"]):
                raise ValueError("Group attribute changed in Blender.")
            attr.data.foreach_set("value", mask["face_groups"])
            obj.data.update()
            obj["chisel_stamp"] = stamp
        changed = obj is None or obj.get("chisel_stamp") != stamp
        if obj is None:
            obj = bpy.data.objects.new(mask["name"], _mesh(mask))
            obj[MASK_KEY] = mid
            obj["chisel_stamp"] = stamp
            coll.objects.link(obj)
        elif obj.get("chisel_stamp") != stamp:
            old = obj.data
            if (mask.get("space") and mask.get("face_groups") is not None and
                    len(old.vertices)==len(mask["verts"]) and
                    [list(f.vertices) for f in old.polygons]==mask["faces"] and
                    wire_edges.read(old)==mask.get("wires",[]) and
                    "chisel_face_group" in old.attributes and old.users==1 and not old.shape_keys):
                from .sculpt_handoff import update_positions
                update_positions(old, mask)
            else:
                rebuilt = _mesh(mask)
                for slot in old.materials:
                    rebuilt.materials.append(slot)
                obj.data = rebuilt
            obj["chisel_stamp"] = stamp
            if old.users == 0:
                bpy.data.meshes.remove(old)
        # Record the cage references in saved .blend files. Project state remains authoritative.
        if mask.get("edit_guard"):
            encoded = json.dumps(mask["edit_guard"], separators=(",", ":"))
            if obj.get("chisel_edit_guard") != encoded:
                obj["chisel_edit_guard"] = encoded
        elif "chisel_edit_guard" in obj:
            del obj["chisel_edit_guard"]
        if changed and ("object_origin" in mask or "chisel_pivot" in obj):
            pivot = mask.get("object_origin", (0, 0, 0))
            # Only move our own translation. Leave external deltas intact.
            previous = obj.get("chisel_pivot", (0, 0, 0))
            from mathutils import Vector
            obj.location = (obj.location - Vector(previous)) + Vector(pivot)
            obj["chisel_pivot"] = list(pivot)
        if changed and ("object_rotation" in mask or "chisel_rotation" in obj):
            from mathutils import Quaternion
            old_q = Quaternion(obj.get("chisel_rotation", (1, 0, 0, 0)))
            new_q = Quaternion(mask.get("object_rotation", (1, 0, 0, 0)))
            external = obj.matrix_basis.to_quaternion() @ old_q.inverted()
            obj.rotation_mode = 'QUATERNION'
            obj.rotation_quaternion = external @ new_q if abs(external.w) < 0.9999999 else new_q
            obj["chisel_rotation"] = list(new_q)
        if obj.name != mask["name"] and not obj.name.startswith(mask["name"] + "."):
            from .sculpt_strand import _outputs, SOURCE
            linked = _outputs(obj.name)
            obj.name = mask["name"]
            for strand in linked:
                strand[SOURCE] = obj.name
            obj.data.name = mask["name"]
        for other in list(obj.users_collection):
            if other is not coll:
                other.objects.unlink(obj)
        if obj.name not in coll.objects:
            coll.objects.link(obj)
        if mask.get("source_signature"):
            obj["chisel_folder"] = mask["folder"]
            continue
        mat = _material(mask["color"])
        if not obj.data.materials or (obj.data.materials[0] is not mat and len(obj.data.materials)==1
                                      and obj.data.materials[0] and obj.data.materials[0].name.startswith("Chisel Maske ")):
            obj.data.materials.clear()
            obj.data.materials.append(mat)
        rgb = tuple(int(mask["color"][i:i + 2], 16) / 255 for i in (1, 3, 5))
        obj.color = (*rgb, 1.0)
        obj.show_in_front = True  # a net lying on the surface, seen over the original like a retopo cage
        obj.show_wire = True
        obj.show_all_edges = True
        obj["chisel_folder"] = mask["folder"]
        obj["chisel_mirror"] = bool(mask.get("mirror"))
    return {"folders": len(colls), "masks": len(masks)}


def _remove_object(obj):
    mesh = obj.data if obj.type == "MESH" else None
    bpy.data.objects.remove(obj, do_unlink=True)
    if mesh is not None and mesh.users == 0:
        bpy.data.meshes.remove(mesh)


# ------------------------------------------------------------------ for agents
# The person's masks are ground truth for part names and borders. Agents read them (masks_list, scene_inspect)
# but never change them: every agent write tool refuses mask objects and folder collections (guard).
ABOUT = ("Masks are the PERSON's own part definitions, drawn on the model in the viewer (Full Mode): a folder "
         "names a part (folders nest, e.g. 'Gesicht/Auge L'), a mask is a net lying on the surface that marks "
         "exactly which area belongs to it. Treat names and borders as ground truth. They are read-only for "
         "agents: Chisel rebuilds the mask objects from the project after every change, and write tools refuse "
         "them. Side: the model's own left/right (front faces -Y, so the model's left is +X).")
SIDE_EPS = 0.004  # m: closer to X = 0 counts as the middle


def _paths(folders):
    by_id = {f["id"]: f for f in folders}

    def path(fid):
        parts, seen = [], set()
        while fid in by_id and fid not in seen:
            seen.add(fid)
            parts.append(by_id[fid]["name"])
            fid = by_id[fid]["parent"]
        return "/".join(reversed(parts))
    return {fid: path(fid) for fid in by_id}


def _side(xmin, xmax):
    if xmin > SIDE_EPS:
        return "left"
    if xmax < -SIDE_EPS:
        return "right"
    if abs(xmin) <= SIDE_EPS and abs(xmax) <= SIDE_EPS:
        return "middle"
    return "both"


def _pieces(verts, faces):
    """connected pieces of the net (a mirrored mask usually has one per side)"""
    parent = list(range(len(verts)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for f in faces:
        for i in f[1:]:
            ra, rb = find(f[0]), find(i)
            if ra != rb:
                parent[rb] = ra
    groups = {}
    for f in faces:
        groups.setdefault(find(f[0]), set()).update(f)
    return [sorted(g) for g in groups.values()]


def _bounds(points):
    lo = [min(p[k] for p in points) for k in range(3)]
    hi = [max(p[k] for p in points) for k in range(3)]
    r = lambda v: [round(c, 4) for c in v]  # noqa: E731
    return {"min": r(lo), "max": r(hi), "size": r([hi[k] - lo[k] for k in range(3)]),
            "center": r([(hi[k] + lo[k]) / 2 for k in range(3)])}


def _area(verts, faces):
    total = 0.0
    for f in faces:
        a = verts[f[0]]
        for k in range(1, len(f) - 1):
            b, c = verts[f[k]], verts[f[k + 1]]
            u = [b[i] - a[i] for i in range(3)]
            v = [c[i] - a[i] for i in range(3)]
            cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
            total += 0.5 * (cr[0] ** 2 + cr[1] ** 2 + cr[2] ** 2) ** 0.5
    return total


def _lies_on(center):
    """the model object the mask sits on (closest visible non-mask mesh)"""
    from mathutils import Vector
    best, dist = None, float("inf")
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH" or is_mask(obj) or "chisel_from_mask" in obj.keys() or not obj.visible_get():
            continue  # neither a mask nor a net made from one
        local = obj.matrix_world.inverted() @ Vector(center)
        ok, loc, _n, _i = obj.closest_point_on_mesh(local)
        if ok:
            d = (obj.matrix_world @ loc - Vector(center)).length
            if d < dist:
                best, dist = obj.name, d
    return best


def describe(project, folder=None, geometry=False, coverage=True):
    """everything an agent needs to read the person's folders and masks"""
    folders = project.folders()
    masks = project.masks()
    paths = _paths(folders)
    if folder:
        want = str(folder).strip().strip("/").lower()
        keep = {fid for fid, p in paths.items()
                if fid == folder or p.lower() == want or p.lower().startswith(want + "/")
                or p.lower().rsplit("/", 1)[-1] == want}
        if not keep:
            from .blender_ops import ToolError
            raise ToolError(f"No folder '{folder}'. Folders: {sorted(paths.values())}")
        sub = set(keep)
        for fid in keep:
            prefix = paths[fid] + "/"
            sub |= {f for f, p in paths.items() if p.startswith(prefix)}
        folders = [f for f in folders if f["id"] in sub]
        masks = [m for m in masks if m["folder"] in sub]
    objects = {o.get(MASK_KEY): o.name for o in bpy.data.objects if is_mask(o)}
    if any(m["id"] not in objects for m in masks):  # self-healing: an older scene file was opened
        try:
            sync(project)
            objects = {o.get(MASK_KEY): o.name for o in bpy.data.objects if is_mask(o)}
        except Exception as error:
            print("Chisel: mask sync failed:", error)
    notes = []
    out_masks = []
    for m in masks:
        v, f = m["verts"], m["faces"]
        quads = sum(1 for x in f if len(x) == 4)
        item = {"id": m["id"], "name": m["name"], "path": f'{paths.get(m["folder"], "?")}/{m["name"]}',
                "folder": paths.get(m["folder"]), "object": objects.get(m["id"]), "color": m["color"],
                "mirrored": bool(m.get("mirror")), "faces": len(f), "quads": quads, "other_faces": len(f) - quads,
                "verts": len(v)}
        if v and f:
            b = _bounds(v)
            item.update(side=_side(b["min"][0], b["max"][0]), bounds=b,
                        area_cm2=round(_area(v, f) * 1e4, 1), lies_on=_lies_on(b["center"]))
            pieces = []
            for idx in _pieces(v, f):
                pb = _bounds([v[i] for i in idx])
                pieces.append({"side": _side(pb["min"][0], pb["max"][0]), "center": pb["center"], "size": pb["size"],
                               "verts": len(idx)})
            item["pieces"] = pieces
            sides = {p["side"] for p in pieces}
            if len(pieces) > 1 and {"left", "right"} <= sides:
                notes.append(f"Mask '{item['path']}' has a left AND a right piece (drawn mirrored); "
                             f"the folder name may only name one side.")
            if item["other_faces"]:
                notes.append(f"Mask '{item['path']}' has {item['other_faces']} faces that are not quads "
                             f"(the person may still be editing).")
        else:
            item["empty"] = True
            notes.append(f"Mask '{item['path']}' has no faces yet.")
        if item["object"] is None:
            notes.append(f"Mask '{item['path']}' has no Blender object yet (it is synced on the next change).")
        if geometry:
            item["geometry"] = {"verts": v, "faces": f, "mirror_partner": m.get("mir")}
        out_masks.append(item)
    by_folder = {}
    for m in out_masks:
        by_folder.setdefault(m["folder"], []).append(m["name"])
    out_folders = []
    for fo in folders:
        p = paths[fo["id"]]
        children = [paths[c["id"]].rsplit("/", 1)[-1] for c in folders if c["parent"] == fo["id"]]
        item = {"id": fo["id"], "name": fo["name"], "path": p, "parent": paths.get(fo["parent"]),
                "origin": fo["origin"], "subfolders": children, "masks": by_folder.get(p, [])}
        if not children and not item["masks"]:
            item["empty"] = True
        out_folders.append(item)
    empty = [f["path"] for f in out_folders if f.get("empty")]
    if empty:
        notes.append(f"Folders without masks yet (named, not marked): {empty}")
    out = {
        "about": ABOUT,
        "summary": f"{len(out_folders)} folders, {len(out_masks)} masks"
                   + (f" ({sum(1 for m in out_masks if m.get('faces'))} with faces)" if out_masks else ""),
        "folders": out_folders,
        "masks": out_masks,
        "notes": notes,
    }
    if coverage and not folder:
        from . import mask_coverage
        try:
            cov = mask_coverage.coverage(masks, {m["id"]: m.get("lies_on") for m in out_masks})
        except Exception as error:  # a report, never a reason for masks_list to fail
            cov = {"error": str(error)}
        if cov:
            out["coverage"] = cov
            for item in cov.values() if isinstance(cov, dict) else []:
                if isinstance(item, dict) and item.get("note"):
                    notes.append(item["note"])
    return out


def resolve(project, key):
    """a mask id, name or path ('gesicht/Nase/Nase 1') -> id"""
    key = str(key or "").strip().strip("/")
    masks = project.masks()
    paths = _paths(project.folders())
    for m in masks:
        if key in (m["id"], m["name"]) or key.lower() == f'{paths.get(m["folder"], "")}/{m["name"]}'.lower():
            return m["id"]
    for m in masks:
        if m["name"].lower() == key.lower():
            return m["id"]
    from .blender_ops import ToolError
    raise ToolError(f"No mask '{key}'. Masks: {[paths.get(m['folder'], '?') + '/' + m['name'] for m in masks]}")


def resolve_many(project, mask=None, masks=None, folder=None):
    """mask / masks / folder (with subfolders, only masks that have faces) -> list of ids"""
    from .blender_ops import ToolError
    ids = [resolve(project, k) for k in ([mask] if mask else []) + list(masks or [])]
    if folder:
        found = [m["id"] for m in describe(project, folder, coverage=False)["masks"] if m.get("faces")]
        if not found:
            raise ToolError(f"Folder '{folder}' has no mask with faces yet.")
        ids += found
    if not ids:
        raise ToolError("Give mask, masks or folder (masks_list shows them).")
    return list(dict.fromkeys(ids))


def object_info(obj, project):
    """extra scene_inspect fields for mask objects and folder collections"""
    mid = obj.get(MASK_KEY)
    if mid is None:
        return None
    mask = project.mask(mid)
    paths = _paths(project.folders())
    folder = paths.get(mask["folder"]) if mask else None
    return {"user_mask": {"id": mid, "folder": folder, "path": f"{folder}/{mask['name']}" if mask else None,
                          "read_only": True, "read_with": "masks_list"}}


GROUP_KEYS = {"group", "groups", "collection"}


def guard(project, tool, args):
    """refuse an agent write that names a mask object, or a folder collection as a group"""
    objects = {o.name for o in bpy.data.objects if is_mask(o)}
    groups = {c.name for c in bpy.data.collections if c.get(FOLDER_KEY)}
    if not objects and not groups:
        return

    def walk(value, key=None):
        if isinstance(value, str):
            # a folder may share its name with a model object ('Kopf'): collections only count as a group
            if value in objects or (key in GROUP_KEYS and value in groups):
                return value
        elif isinstance(value, dict):
            for k, v in value.items():
                hit = walk(v, k)
                if hit:
                    return hit
        elif isinstance(value, (list, tuple)):
            for v in value:
                hit = walk(v, key)
                if hit:
                    return hit
        return None
    hit = walk(args)
    if hit:
        from .blender_ops import ToolError
        raise ToolError(f"'{hit}' belongs to the person's masks (Full Mode), which are read-only for agents. "
                        f"Read them with masks_list; ask the person if a mask should change. ({tool} refused)")


@contextlib.contextmanager
def hidden_masks():
    """Exclude mask objects from the Full mode reference export."""
    changed = []
    for obj in bpy.context.scene.objects:
        if is_mask(obj) and not obj.hide_get():
            try:
                obj.hide_set(True)
                changed.append(obj)
            except RuntimeError:
                pass
    try:
        yield
    finally:
        for obj in changed:
            try:
                obj.hide_set(False)
            except (RuntimeError, ReferenceError):
                pass


def geometry():
    """every mask object as Blender has it (main thread): world-space points, edges, faces and Blender's own
    triangles (loop_triangles). Read only; the reference for the viewer's drawing (tests/mask_parity_test.py)."""
    out = []
    for obj in bpy.data.objects:
        if not is_mask(obj) or obj.type != "MESH":
            continue
        mesh = obj.data
        mesh.calc_loop_triangles()
        mw = obj.matrix_world
        out.append({
            "id": obj[MASK_KEY], "name": obj.name, "modifiers": [m.type for m in obj.modifiers],
            "verts": [list(mw @ v.co) for v in mesh.vertices],
            "edges": [list(e.vertices) for e in mesh.edges],
            "faces": [list(poly.vertices) for poly in mesh.polygons],
            "tris": [list(t.vertices) for t in mesh.loop_triangles],
        })
    return out
