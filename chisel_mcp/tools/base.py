# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool type, shared schema pieces, small helpers and lazy imports of the work modules."""

import json



VEC3 = {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3}


COLOR = {"oneOf": [{"type": "string", "pattern": "^#?[0-9a-fA-F]{6}$"}, VEC3],
         "description": "'#RRGGBB' like a color picker (preferred) or linear [r, g, b] 0..1"}


MATERIAL = {
    "type": "object", "additionalProperties": False,
    "description": "Material to create or update on the object (linear RGB 0..1)",
    "properties": {
        "name": {"type": "string"}, "base_color": COLOR,
        "roughness": {"type": "number", "minimum": 0, "maximum": 1},
        "metallic": {"type": "number", "minimum": 0, "maximum": 1},
        "emission_color": COLOR, "emission_strength": {"type": "number", "minimum": 0},
    },
}


OPERATIONS = {
    "type": "array", "maxItems": 12,
    "description": "mesh_modify operations to run right after creation, e.g. [{\"op\":\"bevel\",\"width\":0.03}]",
    "items": {"type": "object", "properties": {"op": {"type": "string"}}, "required": ["op"],
              "additionalProperties": True},
}


BATCHABLE = ("texture_project", "regions_auto", "paint_regions", "paint_at", "texture_bake", "rig_biped",
             "attach_to", "part_split", "part_cut", "part_fit", "part_merge", "remesh_local", "animate_walk","object_add", "mesh_from_data", "profile_extrude", "scatter", "place_on_surface", "object_transform",
             "object_duplicate", "object_delete", "group_delete", "object_boolean", "mesh_modify", "sculpt_region",
             "material_set", "file_import")


GROUPING = {
    "group": {"type": "string", "description": "Put the object into this group (collection); group_delete removes all"},
    "replace": {"type": "boolean", "default": False, "description": "Delete an existing object with this name first"},
}


SIDE = {"type": "string", "enum": ["top", "bottom", "front", "back", "side", "left"], "default": "top",
        "description": "Look/ray direction: top = from above, front = from -Y, side = from +X"}


READ = {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False}


WRITE = {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False}


LOCKED = ("LOCKED: the user is editing the scene in Full Mode. Do not retry now. "
          "Tell the user you are waiting and continue after they finish.")


class BuildError(Exception):
    """A build batch stopped early; args[0] holds the partial result."""


class Tool:
    def __init__(self, name, title, description, schema, fn, write=False, annotations=None,
                 checkpoint_label=None, enabled=True, background=False, repeatable=False, direct=False):
        self.direct = direct  # runs in the request thread, never touches bpy
        self.name, self.title, self.description = name, title, description
        self.schema = {"type": "object", "properties": {}, "additionalProperties": False, **schema}
        self.fn = fn
        self.write = write
        self.annotations = dict(annotations or (WRITE if write else READ), title=title)
        self.checkpoint_label = checkpoint_label
        self.enabled = enabled
        self.background = background
        self.repeatable = repeatable
        if background:
            self.schema["properties"] = dict(self.schema["properties"], background={
                "type": "boolean", "default": False,
                "description": "Run as a job: returns a job_id at once; then call job_wait. Use for slow work."})

    def descriptor(self):
        data = {"name": self.name, "title": self.title, "description": self.description,
                "inputSchema": self.schema, "annotations": self.annotations}
        if self.repeatable:  # polling the same call is expected, not a loop
            data["_meta"] = {"io.ai-workspace/progress": {"repeatable": True}}
        return data


def _ops():
    from .. import blender_ops
    return blender_ops


def _text(payload):
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"), default=str)


def _models(app, what, a):
    from ..blender_ops import ToolError

    try:
        if what == "scan":
            return app.models_scan(a["roots"], a.get("max_depth", 7), a.get("time_limit", 120))
        data = app.models_found()
        for item in data["found"]:
            item["paths"] = item.get("paths", [])[:3]
        return data
    except ValueError as error:
        raise ToolError(str(error)) from None


def _switch(app, name, create):
    from ..blender_ops import ToolError

    try:
        return app.switch_project(name, create)
    except ValueError as error:
        raise ToolError(str(error)) from None


def _open_blend(app, path, name=None):
    from ..blender_ops import ToolError

    try:
        return app.open_blend(path, name)
    except ValueError as error:
        raise ToolError(str(error)) from None


def _guides():
    from .. import guides
    return guides


def _masks():
    from .. import mask_objects
    return mask_objects


def _mesh():
    from .. import mask_mesh
    return mask_mesh


def _tex():
    from .. import texturing
    return texturing


def _regions():
    from .. import part_regions
    return part_regions


def _mark():
    from .. import marking
    return marking


def _anim():
    from .. import animation
    return animation


def _shaping():
    from .. import shaping
    return shaping


def _fit():
    from .. import fitting
    return fitting


def _merge():
    from .. import merging
    return merging


def _cut():
    from .. import cutting
    return cutting


def _segment():
    from .. import segment
    return segment


def _remesh():
    from .. import remesh
    return remesh


def _references():
    from .. import references
    return references


def _job_view(app, job, job_id):
    from ..blender_ops import ToolError

    if job is None:
        raise ToolError(f"Unknown job '{job_id}'. Recent jobs: {[j['job_id'] for j in app.jobs.list()[:10]]}")
    return job.view()


def _error(text, structured=None):
    out = {"isError": True, "content": [{"type": "text", "text": text}]}
    if structured is not None:
        out["structuredContent"] = structured
    return out
