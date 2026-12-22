# SPDX-License-Identifier: AGPL-3.0-or-later
"""Only non-polygon edges need explicit storage. IDs are cage vertex IDs."""


def read(mesh):
    used = {loop.edge_index for loop in mesh.loops}
    return sorted(sorted(e.vertices) for e in mesh.edges if e.index not in used)


def checked(pairs, verts, faces):
    if not isinstance(pairs, list) or len(pairs)>100000:
        raise ValueError("Invalid loose edges.")
    if not pairs:
        return []
    occupied = {tuple(sorted((f[i-1], v))) for f in faces for i, v in enumerate(f)}
    out = []
    for pair in pairs:
        if (not isinstance(pair, list) or len(pair)!=2 or
                not all(type(v) is int and 0<=v<len(verts) for v in pair)):
            raise ValueError("Invalid edge endpoints.")
        a, b = sorted(pair)
        if (a, b) in occupied or verts[a] == verts[b]:
            raise ValueError("Duplicate or collapsed edge.")
        occupied.add((a,b))
        out.append([a,b])
    return sorted(out)


def observe(project, *, sync=False):
    """Blender thread. Recover old unrecorded wires only on the exact cage revision."""
    import bpy
    import json
    from . import sculpt_handoff as hand
    from .ops.owner import scene_mismatch
    if scene_mismatch(project):
        return project.masks()
    with project._lock:
        rows = {r['id']:r for r in project.state.get("masks",[]) if r.get("space")}
        if sync:
            # Do not rescan every mesh for every unrelated save.
            rows = {mid:r for mid,r in rows.items() if "wires" not in r}
            if not rows:
                return
        locks = set()
        for obj in bpy.context.scene.objects:
            mid = obj.get("chisel_mask")
            row = rows.get(mid)
            if row is None or obj.type!='MESH' or obj.get("chisel_stamp")!=hand.stamp(row):
                continue
            me = obj.data
            if not sync and (hand.sensitive(me) or me.users!=1 or any(e.use_seam or e.use_edge_sharp for e in me.edges)
                    or any(f.use_smooth for f in me.polygons)):
                locks.add(mid)
            pairs = read(me)
            if pairs or row.get("wires"):
                if (len(me.vertices)!=len(row["verts"]) or
                        [list(f.vertices) for f in me.polygons]!=row["faces"] or
                        pairs!=row.get("wires",pairs)):
                    raise ValueError("Blender edge topology changed. Reopen before editing.")
                if "wires" not in row:
                    row["wires"] = checked(pairs,row["verts"],row["faces"])
        if sync:
            return
        project._attribute_meshes = locks
        file = project.root / "sculpt_masks.json"
        if file.exists():
            locks = locks.union(p.get("editId") for p in json.loads(file.read_text(encoding="utf8"))["parts"].values() if p["masks"])
        locks = locks.union(getattr(project,"_strand_targets",()))
        return [dict(r, topology_locked=True) if r["id"] in locks else r for r in project.masks()]
