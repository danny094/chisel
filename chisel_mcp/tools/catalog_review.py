# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: Renders, batches, versions, annotations and references."""

from .base import BATCHABLE, Tool, WRITE, _ops, _references
from .catalog_refparts import refparts_tools
from .helpers import _ref_image, _ref_view


def tools(app, project, summary):
    return [
        Tool(
            "render_preview", "Render preview",
            "Render one image with several views side by side (front, side, three_quarter, back, left, top). "
            "Images cost many tokens: use mesh_analyze for numbers and render only to judge shape. "
            "style: studio (fast, materials, outlines), clay (uniform color), matcap, final (EEVEE light, shows emission, "
            "slower), toon (EEVEE with ink lines for comic looks).",
            {"properties": {
                "views": {"type": "array", "items": {"type": "string", "enum": ["front", "back", "side", "left",
                                                                              "top", "three_quarter"]},
                          "minItems": 1, "maxItems": 4},
                "size": {"type": "integer", "minimum": 128, "maximum": 768, "default": 384},
                "style": {"type": "string", "enum": ["studio", "clay", "matcap", "final", "toon"],
                          "default": "studio"},
                "compare_reference": {"type": "string", "pattern": "^r\\d{4}$",
                                      "description": "put this reference image first, same height, to compare"},
                "frames": {"type": "array", "items": {"type": "integer"}, "maxItems": 4,
                           "description": "animation frames to show, e.g. [1, 7, 13] (each view per frame)"},
                "backdrop": {"type": "string", "enum": ["dark", "light"], "default": "dark",
                             "description": "light matches bright studio references"},
                "objects": {"type": "array", "items": {"type": "string"}},
            }},
            None,
        ),
        Tool(
            "build", "Build in one step",
            "Run several write tools in order as ONE step with ONE checkpoint. Use this to build or change "
            "several objects at once (saves calls and keeps the version history readable). "
            f"Allowed tools: {', '.join(BATCHABLE)}. Stops at the first failing step; earlier steps stay applied "
            "and are saved.",
            {"properties": {
                "label": {"type": "string", "description": "Short name for the checkpoint, e.g. 'Haus Grundform'"},
                "steps": {"type": "array", "minItems": 1, "maxItems": 40, "items": {
                    "type": "object", "additionalProperties": False, "required": ["tool"],
                    "properties": {"tool": {"type": "string", "enum": list(BATCHABLE)},
                                   "args": {"type": "object"}}}},
            }, "required": ["label", "steps"]},
            None, write=True, checkpoint_label=lambda a: a["label"], background=True,
        ),
        Tool(
            "version_list", "List versions",
            "List checkpoints. Every write tool creates one automatically.",
            {}, lambda a: {"active": project.state.get("active"), "versions": project.versions()},
        ),
        Tool(
            "version_checkpoint", "Save checkpoint",
            "Save a named checkpoint of the current scene.",
            {"properties": {"label": {"type": "string"}}, "required": ["label"]},
            lambda a: _ops().checkpoint(project, a["label"], tool="version_checkpoint"),
            annotations=WRITE,
        ),
        Tool(
            "version_restore", "Restore version",
            "Load an earlier checkpoint into the scene. Later versions stay available.",
            {"properties": {"id": {"type": "string", "pattern": "^v\\d{4}$"}}, "required": ["id"]},
            lambda a: _ops().version_restore(project, a["id"]),
            annotations=WRITE, write=True,
        ),
        Tool(
            "annotations_list", "List annotations",
            "Notes the user pinned on the model in the viewer, with world point, object, position words and "
            "a suggested sculpt radius. Check this before and after a work step.",
            {"properties": {"status": {"type": "string", "enum": ["open", "resolved", "all"], "default": "open"}}},
            lambda a: {"annotations": project.annotations(a.get("status", "open"))},
        ),
        Tool(
            "annotation_resolve", "Resolve annotation",
            "Mark a user annotation as done, with a short note of what you changed.",
            {"properties": {"id": {"type": "string"}, "note": {"type": "string"}}, "required": ["id"]},
            lambda a: project.resolve_annotation(a["id"], a.get("note")) or {"error": "not found"},
            annotations=WRITE,
        ),
        Tool(
            "references_list", "List references",
            "Reference images the user added in the viewer, each with a comment that says what to take from it "
            "(shape, colors, proportions), optional view (front/back/side/left/top) and object. Text only, cheap. "
            "Read the comments before modeling; fetch an image with reference_get only if you can see images.",
            {}, lambda a: {"references": [_ref_view(r) for r in project.references()]}, direct=True,
        ),
        Tool(
            "reference_get", "Get reference image",
            "Return one reference image (PNG, max 1024 px) plus its comment.",
            {"properties": {"id": {"type": "string", "pattern": "^r\\d{4}$"}}, "required": ["id"]},
            lambda a: _ref_image(project, a["id"]), direct=True,
        ),
        Tool(
            "reference_add", "Add reference",
            "Add a local image file as reference (for example a generated concept) with a comment. "
            "With a view it is also shown in Blender behind the model.",
            {"properties": {
                "path": {"type": "string"}, "comment": {"type": "string"},
                "view": {"type": "string", "enum": ["front", "back", "side", "left", "top"]},
                "object": {"type": "string"},
            }, "required": ["path", "comment"]},
            lambda a: _ref_view(_references().add_from_path(app, a["path"], a["comment"], a.get("view"),
                                                             a.get("object"))),
            annotations=WRITE, direct=True,
        ),
        *refparts_tools(app),
    ]
