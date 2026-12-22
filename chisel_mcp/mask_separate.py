# SPDX-License-Identifier: AGPL-3.0-or-later
"""Partition one stored face group. The client supplies no replacement geometry."""


def separate_group(draft, mask, request):
    group = request.get("group")
    groups, faces = mask["face_groups"], mask["faces"]
    selected = {i for i, g in enumerate(groups) if g == group}
    if type(group) is not int or group <= 0 or not 0 < len(selected) < len(faces):
        raise ValueError("Select a group and leave at least one face in the original.")
    guard = mask.get("edit_guard") or {}
    moving = {v for i in selected for v in faces[i]}
    fixed = {v for f, g in zip(faces, groups) if g in guard.get("groups", ()) for v in f}
    fixed.update(v for edge in guard.get("edges", ()) for v in edge)
    if moving & fixed:
        raise ValueError("The cut touches protected geometry.")
    stay = {v for i, f in enumerate(faces) if i not in selected for v in f}
    shared = moving & stay
    rules = mask.get("form_rules") or {}
    mods = mask.get("modifiers") or []
    if any(shared.intersection(e) for mod in mods for e in mod["edges"]):
        raise ValueError("A bevel touches the cut. Adjust it before separating.")
    if shared.intersection(mask.get("cut_verts") or []):
        raise ValueError("The cut touches a knife marker.")
    if any(shared.intersection(line) for line in rules.get("lines", [])) or any(
            selected.intersection(p) and set(p) - selected for p in rules.get("planes", [])):
        raise ValueError("A form rule crosses the cut.")
    if any(i != j for i, j in enumerate(mask.get("mir") or [])):
        raise ValueError("The part has stored mirror partners.")

    def partition(detached):
        fs = {i: j for j, i in enumerate(i for i in range(len(faces)) if (i in selected) == detached)}
        # Loose vertices stay on the original. Shared points get independent copies.
        verts = sorted(moving) if detached else sorted(set(range(len(mask["verts"]))) - (moving - stay))
        vs = {v: j for j, v in enumerate(verts)}
        mapped = []
        for mod in mods:
            edges = [[vs[a], vs[b]] for a, b in mod["edges"] if a in vs and b in vs]
            if edges:
                mapped.append(dict(mod, edges=edges))
        form = dict(free=[fs[i] for i in rules.get("free", []) if i in fs],
                    planes=[[fs[i] for i in plane] for plane in rules.get("planes", []) if plane[0] in fs],
                    lines=[[vs[v] for v in line] for line in rules.get("lines", []) if line[0] in vs])
        return dict(verts=[mask["verts"][v] for v in verts], mir=list(range(len(verts))),
                    faces=[[vs[v] for v in faces[i]] for i in fs], face_groups=[groups[i] for i in fs],
                    cut_verts=[vs[v] for v in mask.get("cut_verts") or [] if v in vs],
                    modifiers=mapped, form_rules=form), vs

    left, index = partition(False)
    right, _ = partition(True)
    if guard:
        left["edit_guard"] = dict(groups=guard["groups"], edges=[[index[v] for v in e] for e in guard["edges"]])
    original = draft.update_mask(mask["id"], left, expected_revision=request["revision"])
    prefix = "Group" if request.get("language") == "en" else "Gruppe"
    names = {m["name"].casefold() for m in draft.state["masks"] if m["folder"] == mask["folder"]}
    name, n = f"{prefix} {group}", 1
    while name.casefold() in names:
        n += 1
        name = f"{prefix} {group} ({n})"
    part = draft.add_mask(mask["folder"], name, mask["color"], space=True,
                          object_origin=mask.get("object_origin"), object_rotation=mask.get("object_rotation"), **right)
    if mask.get("straight"):
        part = draft.update_mask(part["id"], {"straight": mask["straight"]})
    return original, [part], draft.state["next_mask"]
