# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: Parts: split, cut, fit, merge, remesh, retopology, normal bake, AI marking interface."""

from .base import Tool, VEC3, _cut, _fit, _mark, _merge, _remesh, _segment
from .helpers import _bake_job, _retopo_job


def tools(app, project, summary):
    return [
        Tool(
            "parts_list", "List parts",
            "Named parts stored on the models: `painted` = parts the person marked in the viewer's paint mode "
            "(e.g. helmet, face, belt; exact borders, use these first), `body` and `colors` from regions_auto. "
            "Each with face count and bounds. Use the names in paint_regions {parts}, paint_at {parts} or part_split.",
            {"properties": {"object": {"type": "string"}}},
            lambda a: _mark().parts_list(**a),
        ),
        Tool(
            "part_split", "Split part off",
            "Separate the faces of named parts (usually painted ones) into their own object, e.g. helmet or backpack "
            "as a separate asset. Keeps materials, UVs and rig weights, so it still bends with the body; the rest "
            "stays in the original object. cap=true closes the openings on both. Export it alone with file_export "
            "{objects: [name]}.",
            {"properties": {
                "object": {"type": "string"},
                "parts": {"type": "array", "items": {"type": "string"}, "minItems": 1},
                "name": {"type": "string", "description": "name of the new object, e.g. Helm"},
                "cap": {"type": "boolean", "default": False, "description": "fill the holes left by the cut"},
            }, "required": ["object", "parts"]},
            lambda a: _mark().part_split(**a), write=True,
            checkpoint_label=lambda a: f"{a.get('name') or ', '.join(a['parts'])} abgetrennt",
        ),
        Tool(
            "part_cut", "Cut part off cleanly",
            "Like part_split, but the cut is a calm line: the zigzag border of the part (it follows triangle edges) is "
            "first smoothed along the surface, then the part is separated. Use it for parts that will be worked on "
            "alone (retopology, detail, export per part). Both objects keep the same border points, so they fit "
            "together again without a step.",
            {"properties": {
                "object": {"type": "string"},
                "parts": {"type": "array", "items": {"type": "string"}, "minItems": 1},
                "name": {"type": "string", "description": "name of the new object"},
                "smooth": {"type": "integer", "minimum": 0, "maximum": 60, "default": 20,
                           "description": "smoothing passes of the cut line (0 = cut along the triangle edges)"},
                "cap": {"type": "boolean", "default": False, "description": "fill the holes left by the cut"},
            }, "required": ["object", "parts"]},
            lambda a: _cut().part_cut(project, **a), write=True,
            checkpoint_label=lambda a: f"{a.get('name') or ', '.join(a['parts'])} sauber abgetrennt",
        ),
        Tool(
            "part_fit", "Fit detail part",
            "Replace the rough version of a part in a coarse model with a separately generated detailed mesh "
            "(hand, head, boot, wheel, lamp, handle...). Works for any shape: the part is aligned to the coarse "
            "region (24 start rotations + ICP), the scale and front/back are chosen by silhouette overlap with the "
            "project's view references, then the coarse geometry is cut away at the attachment and the part is "
            "trimmed with a small overlap into the model. Region: region_box = [x0, y0, x1, y1] pixels on the "
            "reference the model was generated from (default: the front reference; read the image with "
            "reference_get), or region_parts (painted/regions_auto part names). detail_view = from where the "
            "part's own source image looks at it (e.g. a hand photographed from outside the right hand = left, "
            "from outside the left hand = side); strongly recommended for flat parts. The part stays its own "
            "object unless join=true. Check `warnings` and one close render afterwards. Slow-ish (~10-30 s). "
            "mode add: put a NEW part on a model that does not have it (helmet, backpack, holster, mirror): "
            "region_box marks the part on a view reference that SHOWS it (the dressed figure); size, depth and "
            "orientation come from the silhouettes of all view references (pass views = the dressed views if the "
            "project also has views of the bare model); the part touches the model, nothing is cut unless cut=true "
            "(then model vertices hidden inside the part go).",
            {"properties": {
                "object": {"type": "string", "description": "the model (coarse version of the part inside for replace)"},
                "part": {"type": "string", "description": "detailed mesh to put in its place"},
                "region_box": {"type": "array", "items": {"type": "number"}, "minItems": 4, "maxItems": 4},
                "region_reference": {"type": "string", "pattern": "^r\\d{4}$"},
                "region_parts": {"type": "array", "items": {"type": "string"}, "minItems": 1},
                "detail_view": {"type": "string", "enum": ["front", "back", "side", "left", "top", "bottom"],
                                "description": "camera of the part's source image: front = from -Y, back = from "
                                               "+Y, side = from +X, left = from -X, top = from above (+Z), "
                                               "bottom = from below"},
                "views": {"description": "'auto' = all references marked front/back/side/left, 'none', or a list "
                                         "of {reference_id, view}",
                          "anyOf": [{"type": "string", "enum": ["auto", "none"]},
                                    {"type": "array", "items": {"type": "object"}}], "default": "auto"},
                "mode": {"type": "string", "enum": ["replace", "add"], "default": "replace",
                         "description": "replace = swap the model's rough version; add = put a new part on it"},
                "cut": {"type": "boolean", "description": "replace: remove the coarse version (default true); "
                                                          "add: remove model parts hidden inside the part (default false)"},
                "join": {"type": "boolean", "default": False, "description": "merge the part into the model"},
                "overlap": {"type": "number", "minimum": 0,
                            "description": "meters the part reaches into the model at the attachment "
                                           "(default 7 % of the part size)"},
            }, "required": ["object", "part"]},
            lambda a: _fit().part_fit(project, **a), write=True, background=True,
            checkpoint_label=lambda a: f"{a['part']} fitted to {a['object']}",
        ),
        Tool(
            "part_merge", "Merge fitted part",
            "Weld a part placed by part_fit into its body, so both become ONE closed mesh without a visible seam "
            "(head on neck, hand on arm, handle on cup, branch on trunk). The body's hole and the part's open "
            "end are joined by a smooth band; only that band changes, everything else stays put. Every face "
            "remembers its source in the face attribute chisel_part (0 = body, 1.. = parts listed in the "
            "object's chisel_parts). If the seam would fold or stay open, nothing is changed and the error says "
            "why. Run it only after all parts are fitted; equipment (helmet, backpack) is not merged. The part "
            "object is removed unless keep_part=true. Check one close render afterwards.",
            {"properties": {
                "object": {"type": "string", "description": "the body with the hole (the part's chisel_on)"},
                "part": {"type": "string", "description": "the part fitted with part_fit"},
                "band": {"type": "number", "minimum": 0,
                         "description": "how much of the part (m) the smooth band replaces. Default: automatic, as wide "
                                        "as the part stays a tube of the hole's width (wrist yes, palm or jaw no), so a "
                                        "thickness step spreads out; narrower if a wide band would fold"},
                "keep_part": {"type": "boolean", "default": False,
                              "description": "true: the result is a new object <object>_merged, inputs stay"},
            }, "required": ["object", "part"]},
            lambda a: _merge().part_merge(project, **a), write=True, background=True,
            checkpoint_label=lambda a: f"{a['part']} merged with {a['object']}",
        ),
        Tool(
            "remesh_local", "Remesh one region",
            "Even out the triangles in ONE region of a mesh; everything outside stays exactly as it is. Long, thin "
            "or uneven triangles (a part_merge seam, stretched areas, crusty generator output) become even ones of "
            "the surrounding size, the shape stays (points slide along the original surface), plus a light "
            "smoothing that fades out to the border. Region: part = the seam of a part merged with part_merge, or "
            "center + radius (e.g. a viewer note's point), or vertex_group (a painted mask). Keeps the mesh closed "
            "and the chisel_part origin of each face; refuses (nothing changed) if it would break the mesh. Check "
            "one close render: smoothing also softens small real details in the region.",
            {"properties": {
                "object": {"type": "string"},
                "part": {"type": "string", "description": "a part merged with part_merge: its seam is the region"},
                "center": VEC3, "radius": {"type": "number", "exclusiveMinimum": 0,
                                           "description": "sphere region (m), fades out over its outer 30 %"},
                "vertex_group": {"type": "string", "description": "painted mask: weight 1 = full, 0 = untouched"},
                "edge_length": {"type": "number", "exclusiveMinimum": 0,
                                "description": "target edge length (m); default: the triangle size at the border"},
                "iterations": {"type": "integer", "minimum": 1, "maximum": 20, "default": 5},
                "smooth": {"type": "integer", "minimum": 0, "maximum": 20, "default": 3,
                           "description": "smoothing passes after remeshing (0 = keep the shape exactly)"},
            }, "required": ["object"]},
            lambda a: _remesh().remesh_local(project, **a), write=True, background=True,
            checkpoint_label=lambda a: f"Local remesh: {a.get('part') or a.get('vertex_group') or 'sphere'}",
        ),
        Tool(
            "part_retopo", "Quad retopology along the parts",
            "Clean quad mesh (retopology) of an object as a NEW object '<object>_retopo'; the original stays "
            "untouched (source for details / a normal map later). Edge loops follow the "
            "borders of large, clean parts (neck, shoulder, wrist, groin); small or patchy parts only keep their "
            "colors. `density` makes chosen parts finer on top: {\"hand_L\": 3} (max 3; more detail overall = higher "
            "target_faces). Runs as a job (returns job_id; call job_wait): QuadriFlow works in its own background "
            "Blender, stopped after `timeout` s or when RAM runs low (nothing changed); a result with missing parts or "
            "folds is retried. Check renders from 3 sides with wireframe afterwards.",
            {"properties": {
                "object": {"type": "string"},
                "target_faces": {"type": "integer", "minimum": 200, "maximum": 200000, "default": 5000,
                                 "description": "about this many quads in the result"},
                "density": {"type": "object", "additionalProperties": {"type": "number", "exclusiveMinimum": 0},
                            "description": "part name -> quad density factor (1 = normal, up to 3)"},
                "ramp": {"type": "number", "exclusiveMinimum": 0, "default": 0.04,
                         "description": "m from a dense part's border inward over which the density rises softly"},
                "sharp_borders": {"type": "boolean", "default": True,
                                  "description": "edge loops follow the part borders (false = ignore parts)"},
                "adaptive": {"type": "number", "minimum": 0, "maximum": 1, "default": 0.0,
                             "description": "EXPERIMENTAL, off by default: a factor per large part from its measured "
                                            "surface shape (picks up generator crust too). Prefer density for hands/face"},
                "timeout": {"type": "integer", "minimum": 20, "maximum": 1800, "default": 180},
                "name": {"type": "string", "description": "name of the new object (default <object>_retopo)"},
            }, "required": ["object"]},
            lambda a: _retopo_job(app, a), write=True, direct=True,
        ),
        Tool(
            "normal_bake", "Bake details as a normal map",
            "Bring the fine details of a detailed mesh (eyelids, lips, wrinkles, hair strands) back onto a light mesh "
            "as a normal map: typically after part_retopo or mask_densify (source = the original, found "
            "automatically). Only the normal map; for color AND details on a net use texture_bake with source. The "
            "light mesh gets a UV layout 'Detail', smooth shading and a material with the normal map (own copies of "
            "shared materials; the source is not changed); exports to glTF with it. Runs as a job (job_wait): the "
            "bake works in its own background Blender, stopped after `timeout` s or when RAM runs low. Check one "
            "close render_preview with style final (studio does not show normal maps).",
            {"properties": {
                "object": {"type": "string", "description": "the light mesh (e.g. Koerper_retopo, 'Dach Netz')"},
                "source": {"type": "string",
                           "description": "the detailed mesh; default: the part_retopo / mask_densify source"},
                "size": {"type": "integer", "enum": [1024, 2048, 4096], "default": 2048},
                "strength": {"type": "number", "minimum": 0, "maximum": 3, "default": 1.0},
                "extrusion": {"type": "number", "exclusiveMinimum": 0,
                              "description": "ray reach in m (default: measured from the gap between the meshes)"},
                "timeout": {"type": "integer", "minimum": 30, "maximum": 3600, "default": 600},
                "hide_source": {"type": "boolean",
                                "description": "hide the detailed source afterwards (kept for later bakes). Default: "
                                               "yes, except for nets from mask_densify (they cover only part of it)"},
            }, "required": ["object"]},
            lambda a: _bake_job(app, a), write=True, direct=True,
        ),
        Tool(
            "segment_view", "View for part finding",
            "Step 1 of finding the parts of a model (any shape): one plain gray view of the object on white. Look "
            "at it and name the parts you see with boxes, then call segment_apply. Make 2-4 views (front, back, "
            "side, left, top) so every part is seen once. Works with any image model, also small local ones.",
            {"properties": {
                "object": {"type": "string"},
                "view": {"type": "string", "default": "front",
                         "description": "front, back, side, left or top; with zoom: the view the box is on (front~1 = first zoom of front)"},
                "zoom": {"type": "array", "items": {"type": "number"}, "minItems": 4, "maxItems": 4,
                         "description": "[x0, y0, x1, y1] on the earlier image of this view: that piece again, larger, for small parts"},
                "part": {"type": "string",
                         "description": "frame the view on this existing part (e.g. head with kind face), then box its "
                                        "sub-parts and call segment_apply with within=part"},
                "kind": {"type": "string", "enum": ["humanoid", "face", "quadruped", "vehicle", "furniture", "other"],
                         "description": "what the model is: the answer then carries the naming and border rules (guide)"},
                "size": {"type": "integer", "minimum": 128, "maximum": 1024, "default": 448},
            }, "required": ["object"]},
            lambda a: None,
        ),
        Tool(
            "segment_apply", "Store found parts",
            "Step 2: the boxes you named on segment_view images become parts on the faces (a face counts for the "
            "smallest box that covers it; faces no view saw take their neighbours' part). They are stored as the "
            "person's paint layers, so the viewer shows them in colors and the person can correct them with the "
            "brush; part_split cuts a part off. L/R = the model's own sides (front view: its left is on the "
            "image's right).",
            {"properties": {
                "object": {"type": "string"},
                "regions": {"type": "array", "items": {"type": "object", "properties": {
                    "view": {"type": "string"}, "label": {"type": "string"},
                    "box": {"type": "array", "items": {"type": "number"}, "minItems": 4, "maxItems": 4,
                            "description": "[x0, y0, x1, y1], origin top left"}},
                    "required": ["view", "label", "box"]}},
                "coords": {"type": "string", "enum": ["pixels", "unit", "permille"], "default": "pixels",
                           "description": "pixels of the image, unit = 0..1, permille = 0..1000 (Qwen models)"},
                "replace": {"type": "boolean", "default": True,
                            "description": "false: keep the person's layers where no box says anything"},
                "smooth": {"type": "integer", "minimum": 0, "maximum": 10, "default": 2},
                "snap": {"type": "boolean", "default": True,
                         "description": "move the borders onto nearby creases (armpit, groin, wrist fold)"},
                "within": {"type": "string", "description": "refine only this existing part into the boxed sub-parts (head -> face, eyes, nose, mouth); the rest stays"},
            }, "required": ["object", "regions"]},
            lambda a: _segment().segment_apply(project, **a), write=True,
            checkpoint_label=lambda a: "Parts found: " + ", ".join(dict.fromkeys(r.get("label", "") for r in a["regions"]))[:80],
        ),
    ]
