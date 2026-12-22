# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: Editing objects, materials and files."""

from .base import COLOR, Tool, VEC3, WRITE, _ops


def tools(app, project, summary):
    return [
        Tool(
            "group_delete", "Delete group",
            "Delete all objects of a group (collection) at once, e.g. to rebuild the roof.",
            {"properties": {"group": {"type": "string"}}, "required": ["group"]},
            lambda a: _ops().group_delete(a["group"]), write=True,
            checkpoint_label=lambda a: f"Group {a['group']} deleted",
        ),
        Tool(
            "object_transform", "Transform object",
            "Set location, rotation (degrees), scale or absolute dimensions of an object. "
            "apply_transform bakes the transform into the mesh.",
            {"properties": {
                "name": {"type": "string"}, "location": VEC3, "rotation_deg": VEC3, "scale": VEC3,
                "dimensions": VEC3, "apply_transform": {"type": "boolean", "default": False},
            }, "required": ["name"]},
            lambda a: _ops().object_transform(**a), write=True,
            checkpoint_label=lambda a: f"{a['name']} changed",
        ),
        Tool(
            "object_duplicate", "Duplicate object",
            "Copy an object (with its own mesh data), optionally offset in world space.",
            {"properties": {"name": {"type": "string"}, "new_name": {"type": "string"}, "offset": VEC3},
             "required": ["name"]},
            lambda a: _ops().object_duplicate(**a), write=True,
            checkpoint_label=lambda a: f"{a['name']} copied",
        ),
        Tool(
            "object_delete", "Delete object",
            "Remove an object from the scene. Reversible through version_restore.",
            {"properties": {"name": {"type": "string"}}, "required": ["name"]},
            lambda a: _ops().object_delete(a["name"]), write=True,
            checkpoint_label=lambda a: f"{a['name']} deleted",
        ),
        Tool(
            "object_visibility", "Show or hide objects",
            "Hide objects without deleting them (e.g. the high-resolution original after part_retopo + normal_bake: "
            "it stays as the source for later bakes) or show them again. Hidden objects are left out of the viewer, "
            "renders and checkpoints' model.glb.",
            {"properties": {"names": {"type": "array", "items": {"type": "string"}, "minItems": 1},
                            "visible": {"type": "boolean"}}, "required": ["names", "visible"]},
            lambda a: _ops().object_visibility(a["names"], a["visible"]), write=True,
            checkpoint_label=lambda a: ("Shown: " if a["visible"] else "Hidden: ") + ", ".join(a["names"]),
        ),
        Tool(
            "object_boolean", "Boolean",
            "Combine two meshes: difference cuts cutter out of target, union merges, intersect keeps the overlap. "
            "The cutter is deleted unless keep_cutter is true.",
            {"properties": {
                "target": {"type": "string"}, "cutter": {"type": "string"},
                "operation": {"type": "string", "enum": ["difference", "union", "intersect"], "default": "difference"},
                "keep_cutter": {"type": "boolean", "default": False},
            }, "required": ["target", "cutter"]},
            lambda a: _ops().object_boolean(**a), write=True,
            checkpoint_label=lambda a: f"Boolean ({a.get('operation', 'difference')}) on {a['target']}",
        ),
        Tool(
            "mesh_modify", "Modify mesh",
            "Run one or more mesh operations in order on one object (applies existing modifiers too). "
            "ops: remesh_voxel{voxel_size,adaptivity}, decimate{ratio or target_tris}, subdivide{levels}, smooth{factor,iterations}, "
            "solidify{thickness}, bevel{width,segments}, mirror{axis}, modifier{type,settings}, "
            "merge_by_distance{distance}, fill_holes{max_sides}, recalc_normals, remove_loose, remove_small_parts{min_ratio} "
            "(drops generator crumbs), "
            "symmetrize{direction: -X copies the -X half onto +X; use when mesh_analyze symmetry_x_percent > 97: evens out generator wobble}, triangulate, shade_smooth, shade_flat. "
            "Remesh before sculpting low-poly objects.",
            {"properties": {
                "object": {"type": "string"},
                "operations": {"type": "array", "minItems": 1, "maxItems": 12, "items": {
                    "type": "object", "properties": {"op": {"type": "string"}}, "required": ["op"],
                    "additionalProperties": True}},
            }, "required": ["object", "operations"]},
            lambda a: _ops().mesh_modify(a["object"], a["operations"], project=app.project), write=True, background=True,
            checkpoint_label=lambda a: f"{', '.join(o.get('op', '?') for o in a['operations'])} on {a['object']}",
        ),
        Tool(
            "sculpt_region", "Sculpt region",
            "Deform part of a mesh without brush strokes. Region = center+radius in world space "
            "(use the point/suggested_radius from annotations_list) or a vertex_group. "
            "operation: inflate, deflate, smooth, flatten, noise, crack (thin grooves), move (needs offset). "
            "strength is relative to the radius (0.1 subtle, 0.5 strong). symmetric_x mirrors the region.",
            {"properties": {
                "object": {"type": "string"},
                "operation": {"type": "string", "enum": ["inflate", "deflate", "smooth", "flatten", "noise",
                                                         "crack", "move"]},
                "center": VEC3, "radius": {"type": "number", "exclusiveMinimum": 0},
                "vertex_group": {"type": "string"},
                "strength": {"type": "number", "default": 0.3},
                "falloff": {"type": "string", "enum": ["smooth", "linear", "sharp", "constant"], "default": "smooth"},
                "symmetric_x": {"type": "boolean", "default": False},
                "iterations": {"type": "integer", "minimum": 1, "maximum": 50, "default": 3},
                "offset": VEC3,
                "scale": {"type": "number", "exclusiveMinimum": 0, "default": 4.0,
                          "description": "Feature density for noise/crack"},
                "seed": {"type": "integer", "default": 0},
            }, "required": ["object", "operation"]},
            lambda a: _ops().sculpt_region(**a, project=app.project), write=True,
            checkpoint_label=lambda a: f"Sculpt {a['operation']} on {a['object']}",
        ),
        Tool(
            "material_set", "Set material",
            "Create or update the active material of an object. Give colors as '#RRGGBB' (like a color picker).",
            {"properties": {
                "object": {"type": "string"}, "name": {"type": "string"},
                "base_color": COLOR, "roughness": {"type": "number", "minimum": 0, "maximum": 1},
                "metallic": {"type": "number", "minimum": 0, "maximum": 1},
                "emission_color": COLOR, "emission_strength": {"type": "number", "minimum": 0},
            }, "required": ["object"]},
            lambda a: _ops().material_set(**a), write=True,
            checkpoint_label=lambda a: f"Material on {a['object']}",
        ),
        Tool(
            "file_import", "Import file",
            "Import a local .glb/.gltf/.obj/.fbx/.stl/.ply file (for example from a 3D generator). "
            "normalize scales to a height in meters, puts it on the ground and centers it.",
            {"properties": {
                "path": {"type": "string"},
                "normalize": {"type": "object", "properties": {
                    "height": {"type": "number", "exclusiveMinimum": 0},
                    "ground": {"type": "boolean", "default": True},
                    "center": {"type": "boolean", "default": True}}, "additionalProperties": False},
            }, "required": ["path"]},
            lambda a: _ops().file_import(a["path"], a.get("normalize")), write=True, background=True,
            checkpoint_label=lambda a: "Import " + a["path"].replace("\\", "/").rsplit("/", 1)[-1],
        ),
        Tool(
            "file_export", "Export file",
            "Export the scene or some objects into the project's exports folder.",
            {"properties": {
                "filename": {"type": "string"},
                "format": {"type": "string", "enum": ["glb", "obj", "stl", "fbx"], "default": "glb"},
                "objects": {"type": "array", "items": {"type": "string"}},
            }, "required": ["filename"]},
            lambda a: _ops().file_export(project, a["filename"], a.get("format", "glb"), a.get("objects")),
            annotations=WRITE,
        ),
    ]
