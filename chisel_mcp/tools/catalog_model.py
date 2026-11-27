# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: Checking and creating geometry."""

from .base import GROUPING, MATERIAL, OPERATIONS, SIDE, Tool, VEC3, _ops, _shaping


def tools(app, project, summary):
    return [
        Tool(
            "mesh_analyze", "Analyze mesh",
            "Cheap numeric quality check: triangles, holes (boundary edges), non-manifold edges, loose parts, "
            "watertight, X-symmetry percent. Prefer this over renders to judge cleanup work.",
            {"properties": {"object": {"type": "string", "description": "Object name; omit for all meshes"}}},
            lambda a: _ops().mesh_analyze(a.get("object")),
        ),
        Tool(
            "object_add", "Add primitive",
            "Create a primitive mesh object, optionally with exact dimensions, material and modifiers in one call. "
            "prism = gable roof shape (ridge along X), wedge = ramp rising toward +Y, pyramid = 4-sided, "
            "half_cylinder = barrel tile/arch (axis along X, flat side down). "
            "dimensions [x,y,z] in meters override size; scale is baked into the mesh.",
            {"properties": {
                "kind": {"type": "string", "enum": ["cube", "uv_sphere", "ico_sphere", "cylinder", "cone",
                                                    "torus", "monkey", "plane", "prism", "wedge", "pyramid",
                                                    "half_cylinder"]},
                "name": {"type": "string"},
                "location": VEC3, "rotation_deg": VEC3, "scale": VEC3, "dimensions": VEC3,
                "size": {"type": "number", "exclusiveMinimum": 0, "default": 1.0},
                "detail": {"type": "string", "enum": ["low", "medium", "high"], "default": "medium"},
                "smooth": {"type": "boolean"},
                "material": MATERIAL,
                "modifiers": OPERATIONS,
                **GROUPING,
            }, "required": ["kind"]},
            lambda a: _ops().object_add(**a), write=True,
            checkpoint_label=lambda a: f"{a.get('name') or a['kind']} added",
        ),
        Tool(
            "mesh_from_data", "Mesh from data",
            "Create a mesh from explicit vertices (local meters) and faces (vertex index lists, >= 3 each). "
            "For simple custom shapes that no primitive covers. Normals are fixed automatically.",
            {"properties": {
                "name": {"type": "string"},
                "vertices": {"type": "array", "items": VEC3, "minItems": 3, "maxItems": 20000},
                "faces": {"type": "array", "items": {"type": "array", "items": {"type": "integer", "minimum": 0},
                                                     "minItems": 3}, "minItems": 1},
                "location": VEC3, "rotation_deg": VEC3,
                "smooth": {"type": "boolean", "default": False},
                "material": MATERIAL, "modifiers": OPERATIONS, **GROUPING,
            }, "required": ["name", "vertices", "faces"]},
            lambda a: _ops().mesh_from_data(**a), write=True,
            checkpoint_label=lambda a: f"{a['name']} made from data",
        ),
        Tool(
            "profile_extrude", "Profile to solid",
            "Turn a 2D outline into a solid. extrude: outline in a plane (xz = as seen from the front) "
            "with thickness `depth` (gables, arches, signs, door shapes). lathe: points are [radius, height], "
            "spun around Z (vases, columns, towers, bottles). mirror: give only the half with u <= 0. "
            "smooth: curve subdivisions per segment (0 = straight lines).",
            {"properties": {
                "name": {"type": "string"},
                "points": {"type": "array", "minItems": 2, "maxItems": 400,
                           "items": {"type": "array", "items": {"type": "number"}, "minItems": 2, "maxItems": 2}},
                "mode": {"type": "string", "enum": ["extrude", "lathe"], "default": "extrude"},
                "plane": {"type": "string", "enum": ["xz", "yz", "xy"], "default": "xz"},
                "depth": {"type": "number", "exclusiveMinimum": 0, "default": 0.2},
                "mirror": {"type": "boolean", "default": False},
                "smooth": {"type": "integer", "minimum": 0, "maximum": 12, "default": 0},
                "segments": {"type": "integer", "minimum": 3, "maximum": 128, "default": 32},
                "shade_smooth": {"type": "boolean"},
                "location": VEC3, "rotation_deg": VEC3, "material": MATERIAL, "modifiers": OPERATIONS, **GROUPING,
            }, "required": ["name", "points"]},
            lambda a: _shaping().profile_extrude(**a), write=True,
            checkpoint_label=lambda a: f"{a['name']} from profile",
        ),
        Tool(
            "scatter", "Scatter on surface",
            "Place many small instances on a target's surface and merge them into ONE object: roof tiles "
            "(pattern grid, instance half_cylinder), wall stones, rivets, leaves, pebbles. Rays come from `side`; "
            "region [u_min, v_min, u_max, v_max] limits the area in that view's plane (top: x,y; front: x,z; "
            "side: y,z). Instances align to the surface; avoid lists objects to keep free (door, windows).",
            {"properties": {
                "name": {"type": "string"}, "target": {"type": "string"}, "side": SIDE,
                "pattern": {"type": "string", "enum": ["grid", "random"], "default": "random"},
                "count": {"type": "integer", "minimum": 1, "maximum": 2000, "default": 20},
                "spacing": {"type": "array", "items": {"type": "number"}, "minItems": 2, "maxItems": 2,
                            "description": "grid step [u, v] in meters"},
                "stagger": {"type": "boolean", "default": True},
                "region": {"type": "array", "items": {"type": "number"}, "minItems": 4, "maxItems": 4},
                "instance": {"type": "object", "additionalProperties": False, "properties": {
                    "kind": {"type": "string", "enum": ["cube", "half_cylinder", "cylinder", "cone", "ico_sphere",
                                                        "wedge", "prism"]},
                    "size": VEC3, "detail": {"type": "string", "enum": ["low", "medium", "high"]}}},
                "size_jitter": {"type": "number", "minimum": 0, "maximum": 0.9, "default": 0},
                "rotation_jitter_deg": {"type": "number", "minimum": 0, "maximum": 180, "default": 0},
                "tilt_deg": {"type": "number", "minimum": -60, "maximum": 60, "default": 0},
                "align": {"type": "boolean", "default": True},
                "offset": {"type": "number", "default": 0},
                "min_distance": {"type": "number", "minimum": 0, "default": 0},
                "min_facing": {"type": "number", "minimum": 0, "maximum": 1, "default": 0.25},
                "avoid": {"type": "array", "items": {"type": "string"}},
                "seed": {"type": "integer", "default": 0},
                "material": MATERIAL, "modifiers": OPERATIONS, **GROUPING,
            }, "required": ["name", "target"]},
            lambda a: _shaping().scatter(**a), write=True, background=True,
            checkpoint_label=lambda a: f"{a['name']} scattered on {a['target']}",
        ),
        Tool(
            "place_on_surface", "Place on surface",
            "Drop an object onto another along a view axis so it sits exactly on the surface (chimney on a "
            "roof, lamp on a table, sign on a wall). `at` = [u, v] in the plane of `side` (top: x,y; front: x,z; "
            "side: y,z). sink pushes it into the surface by a fraction of its height (0.3 for a chimney).",
            {"properties": {
                "object": {"type": "string"}, "target": {"type": "string"}, "side": SIDE,
                "at": {"type": "array", "items": {"type": "number"}, "minItems": 2, "maxItems": 2},
                "align": {"type": "boolean", "default": False, "description": "rotate Z to the surface normal"},
                "offset": {"type": "number", "default": 0},
                "sink": {"type": "number", "minimum": 0, "maximum": 1, "default": 0},
            }, "required": ["object", "target", "at"]},
            lambda a: _shaping().place_on_surface(**a), write=True,
            checkpoint_label=lambda a: f"{a['object']} placed on {a['target']}",
        ),
        Tool(
            "check_overlaps", "Check overlaps",
            "Find mesh pairs whose surfaces intersect, e.g. tiles poking through a gable. Cheap, no image. "
            "Intended overlaps (door in wall) are expected; look for the unintended ones.",
            {"properties": {
                "objects": {"type": "array", "items": {"type": "string"}, "description": "only check these"},
                "exclude": {"type": "array", "items": {"type": "string"}},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20},
                "include_attached": {"type": "boolean", "default": False},
                "include_same_group": {"type": "boolean", "default": False},
            }},
            lambda a: _shaping().check_overlaps(**a),
        ),
    ]
