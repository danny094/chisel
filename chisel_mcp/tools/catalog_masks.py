# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: The person's folders and masks (read) and meshes made from masks."""

from .base import Tool, _masks, _mesh


def tools(app, project, summary):
    return [
        Tool(
            "masks_list", "List the person's parts (folders & masks)",
            "The person's own naming and marking of the model, made in the viewer's Full Mode. Folders name parts "
            "and nest ('Gesicht/Auge L'); each has an origin point. A mask is a net on the surface that marks exactly "
            "which area belongs to that part. Returns the folder tree, every mask with path, Blender object, color, "
            "side (model's own left/right/both/middle; the model's left is +X), bounds, area, the object it lies on, "
            "connected pieces, and notes on anything ambiguous (e.g. a mirrored mask with pieces on both sides in a "
            "folder named for one side, empty folders). Treat this as ground truth for part names and borders; it is "
            "read-only for agents. Call it before working on named parts of a model.",
            {"properties": {
                "folder": {"type": "string", "description": "Only this folder and its subfolders (name, path or id)"},
                "geometry": {"type": "boolean", "default": False,
                             "description": "Also return vertices (world m), faces and mirror partners per mask"},
            }},
            lambda a: _masks().describe(app.project, a.get("folder"), bool(a.get("geometry"))),
        ),
        Tool(
            "mask_densify", "Mesh from a mask (subdivide onto the form)",
            "Turn one of the person's masks (a coarse quad cage on the model, see masks_list) into a real mesh: "
            "every face is subdivided evenly, every point is laid onto the original along the cage's normal and "
            "evened out along the surface (border fixed). The result is a NEW object '<mask> Netz' (German name kept) in the collection "
            "'Chisel Netze' (an earlier net of the same mask is replaced); the mask itself is not changed. Give the "
            "wanted edge length in mm (e.g. 2 for a face, 10 for a back) or the cuts per cage edge. Returns counts, "
            "edge lengths and the largest distance from the original surface.",
            {"properties": {
                "mask": {"type": "string", "description": "Mask id (m0004), name or path ('gesicht/Nase/Nase 1')"},
                "edge_mm": {"type": "number", "exclusiveMinimum": 0, "description": "Target edge length in mm"},
                "cuts": {"type": "integer", "minimum": 0, "maximum": 12,
                         "description": "Cuts per cage edge instead of edge_mm (0 = only lay onto the form)"},
                "smooth": {"type": "integer", "minimum": 0, "maximum": 20, "default": 3},
            }, "required": ["mask"]},
            lambda a: _mesh().densify(app.project, _masks().resolve(app.project, a["mask"]), a.get("edge_mm"),
                                      a.get("cuts"), a.get("smooth", 3)),
            write=True, checkpoint_label=lambda a: f"Mesh from mask {a['mask']}",
        ),
    ]
