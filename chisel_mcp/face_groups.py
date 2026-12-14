# SPDX-License-Identifier: AGPL-3.0-or-later
"""Optional polygon groups. Zero means an unassigned face."""
GROUP_ATTR = "chisel_face_group"


def checked_groups(groups, faces):
    if groups is None:
        return None
    if not isinstance(groups, list) or len(groups) != len(faces) or any(
        type(group) is not int or not 0 <= group <= 2147483647 for group in groups
    ):
        raise ValueError("face_groups: expected one nonnegative integer per face.")
    return list(groups)


def checked_guard(mask, value):
    """Keep protection on a free cage only. References must survive every update."""
    if value is None:
        return None
    if not isinstance(value, dict) or not mask.get("space") or "face_groups" not in mask:
        raise ValueError("Invalid polygon guard.")
    groups, edges = value.get("groups"), value.get("edges")
    ids = set(mask["face_groups"])
    if not isinstance(groups, list) or any(type(g) is not int or not g or g not in ids for g in groups):
        raise ValueError("Unknown protected group.")
    sides = {tuple(sorted((a, f[k-1]))) for f in mask["faces"] for k, a in enumerate(f)}
    if not isinstance(edges, list) or any(
        not isinstance(e, list) or len(e) != 2 or any(type(v) is not int for v in e)
        or tuple(sorted(e)) not in sides for e in edges
    ):
        raise ValueError("Unknown protected edge.")
    fixed = {v for e in edges for v in e}
    locked = set(groups)
    for f, g in zip(mask["faces"], mask["face_groups"]):
        if g in locked:
            fixed.update(f)
    if any(fixed.intersection(e) for mod in mask.get("modifiers", ()) for e in mod["edges"]):
        raise ValueError("Bevel touches protected geometry.")
    return {"groups": sorted(locked), "edges": edges} if fixed else None


def write_groups(mesh, groups):
    if groups is not None:
        attribute = mesh.attributes.new(GROUP_ATTR, 'INT', 'FACE')
        attribute.data.foreach_set("value", groups)
