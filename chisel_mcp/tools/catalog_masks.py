# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: The person's folders, masks and guide lines (read) and meshes made from masks."""

from .base import Tool, _guides, _masks, _mesh


def tools(app, project, summary):
    return [
        Tool(
            "masks_list", "List the person's parts (folders & masks)",
            "The person's own naming and marking of the model, made in the viewer's Full Mode. Folders name parts "
            "and nest ('Gesicht/Auge L'); each has an origin point. A mask is a net on the surface that marks exactly "
            "which area belongs to that part. Returns the folder tree, every mask with path, Blender object, color, "
            "side (model's own left/right/both/middle; the model's left is +X), bounds, area, the object it lies on, "
            "connected pieces, and notes on anything ambiguous (e.g. a mirrored mask with pieces on both sides in a "
            "folder named for one side, empty folders). Without `folder` also `coverage` per model object: how much "
            "of its surface the masks cover and where the larger unmasked areas are (position words, center, size), "
            "so you know what a net from the masks would leave out. Treat this as ground truth for part names and "
            "borders; it is read-only for agents. Call it before working on named parts of a model.",
            {"properties": {
                "folder": {"type": "string", "description": "Only this folder and its subfolders (name, path or id)"},
                "geometry": {"type": "boolean", "default": False,
                             "description": "Also return vertices (world m), faces and mirror partners per mask"},
            }},
            lambda a: _masks().describe(app.project, a.get("folder"), bool(a.get("geometry"))),
        ),
        Tool(
            "guides_list", "List the person's guide lines",
            "Guide lines the person drew on the model in the viewer's Full Mode, like guides in Illustrator: the "
            "intended form where the model is washed out (sharp edges, contours, the middle line, borders between "
            "parts). Global, not tied to a folder. Returns per line its name, point count, closed, mirror (meant on "
            "both sides of X = 0), mode (surface = through the points and over the high spots, bridging dents; free = straight through space because the "
            "surface there is wrong), length and bounds; with geometry also the points (Blender world m) and which "
            "points are smooth. Read-only for agents. Call it before reshaping or cleaning a generated model.",
            {"properties": {
                "geometry": {"type": "boolean", "default": True, "description": "Also return the points per line"},
            }},
            lambda a: _guides().describe(app.project, a.get("geometry", True)),
        ),
        Tool(
            "mask_densify", "Mesh from a mask (subdivide onto the form)",
            "Turn the person's masks (coarse quad cages on the model, see masks_list) into a real mesh: every "
            "face is subdivided evenly, every point is laid onto the original along the cage's normal and evened "
            "out along the surface (outline fixed). One mask, or several (`masks` / `folder`) as ONE object: points "
            "the person snapped together are welded, so neighbouring masks give one closed net; the borders between "
            "them stay where the person drew them, and the face attribute chisel_net_part tells which mask each face "
            "came from (index into the object's chisel_net_masks). The result is a NEW object '<mask> Netz' (German "
            "name kept) in the collection 'Chisel Netze' (an earlier net of the same masks is replaced); the masks "
            "themselves are not changed. Give the wanted edge length in mm (e.g. 2 for a face, 10 for a back) or the "
            "cuts per cage edge. Returns counts, edge lengths, the largest distance from the original surface and, "
            "for several masks, shared border points and gaps where the person did not snap. Next steps for a game "
            "asset: texture_bake (takes color and details from the original automatically), then file_export.",
            {"properties": {
                "mask": {"type": "string", "description": "Mask id (m0004), name or path ('gesicht/Nase/Nase 1')"},
                "masks": {"type": "array", "items": {"type": "string"},
                          "description": "Several masks (ids, names or paths) joined into one net"},
                "folder": {"type": "string",
                           "description": "All masks with faces in this folder and its subfolders, joined into one net"},
                "name": {"type": "string", "description": "Name of the net (default '<first mask> Netz')"},
                "edge_mm": {"type": "number", "exclusiveMinimum": 0, "description": "Target edge length in mm"},
                "cuts": {"type": "integer", "minimum": 0, "maximum": 12,
                         "description": "Cuts per cage edge instead of edge_mm (0 = only lay onto the form)"},
                "smooth": {"type": "integer", "minimum": 0, "maximum": 20, "default": 3},
            }},
            lambda a: _mesh().densify(app.project, _masks().resolve_many(app.project, a.get("mask"), a.get("masks"),
                                                                         a.get("folder")),
                                      a.get("edge_mm"), a.get("cuts"), a.get("smooth", 3), a.get("name")),
            write=True, checkpoint_label=lambda a: "Mesh from mask " + (
                a.get("mask") or a.get("folder") or ", ".join(a.get("masks") or [])),
        ),
    ]
