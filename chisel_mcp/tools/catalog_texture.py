# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: Textures, colours and painted regions."""

from .base import Tool, _regions, _tex


def tools(app, project, summary):
    return [
        Tool(
            "texture_project", "Project texture",
            "Put a sharp image onto a model as a real texture (front projection, exported to glTF). Default image: "
            "the cut-out input the generator used for this object. Much sharper than generator vertex colors; "
            "use it after mesh cleanup and before/after rigging.",
            {"properties": {
                "object": {"type": "string"}, "image_path": {"type": "string"},
                "view": {"type": "string", "enum": ["front", "back", "side", "left"], "default": "front"},
                "max_size": {"type": "integer", "minimum": 256, "maximum": 4096, "default": 2048},
                "back": {"type": "string", "enum": ["blur", "base", "mirror"], "default": "blur",
                         "description": "Faces turned away from the view: blur = soft colors of the image without "
                                        "details (no face on the back of the head), base = one plain color, "
                                        "mirror = the image again, mirrored"},
                "views": {"description": "More photos of the same object from other sides: 'auto' (default) uses "
                                         "the project's references marked back/side/left; 'none'; or a list of "
                                         "{view, reference_id | image_path}. Each face takes the photo it faces "
                                         "most directly, so the model is sharp all around.",
                          "anyOf": [{"type": "string", "enum": ["auto", "none"]},
                                    {"type": "array", "items": {"type": "object"}}], "default": "auto"},
            }, "required": ["object"]},
            lambda a: _tex().texture_project(project, **a), write=True,
            checkpoint_label=lambda a: f"Texture projected onto {a['object']}",
        ),
        Tool(
            "paint_regions", "Paint regions",
            "Texture a model yourself: give each body/part region a material. Faces are assigned by their center "
            "in world space (meters, Z up, front -Y) or by part names (parts: painted parts from parts_list, or regions_auto "
            "names); later regions win over earlier ones. `base` repaints everything else; without base an already "
            "textured model keeps its look outside the regions. "
            "Region: {name, min:[x,y,z], max:[x,y,z] (null = unbounded), mirror_x (also -x side), "
            "pattern: solid|camo|noise, colors: ['#hex', ...] (camo 2-4, noise 2, solid 1), scale (pattern size, "
            "default 8), roughness, metallic}. Patterns are procedural: sharp at any distance, no UVs needed. "
            "Use mesh_analyze / scene_inspect sizes or one front render to choose region bounds.",
            {"properties": {
                "object": {"type": "string"},
                "base": {"type": "object", "description": "material for all faces no region catches (same keys); omit to "
                                                        "keep the current materials there"},
                "regions": {"type": "array", "maxItems": 24, "items": {"type": "object", "properties": {
                    "name": {"type": "string"},
                    "min": {"type": "array", "items": {"type": ["number", "null"]}, "minItems": 3, "maxItems": 3},
                    "max": {"type": "array", "items": {"type": ["number", "null"]}, "minItems": 3, "maxItems": 3},
                    "mirror_x": {"type": "boolean", "default": False},
                    "parts": {"type": "array", "items": {"type": "string"},
                              "description": "part names from regions_auto (e.g. ['leg.L', 'leg.R']); combined "
                                             "with min/max when both are given"},
                    "pattern": {"type": "string", "enum": ["solid", "camo", "noise"], "default": "solid"},
                    "colors": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 4},
                    "scale": {"type": "number", "default": 8},
                    "roughness": {"type": "number"}, "metallic": {"type": "number"},
                }, "required": ["name", "colors"]}},
            }, "required": ["object", "regions"]},
            lambda a: _tex().paint_regions(**a), write=True,
            checkpoint_label=lambda a: f"{a['object']} painted ({len(a['regions'])} regions)",
        ),
        Tool(
            "texture_bake", "Bake texture",
            "Bake everything the object's materials show (paint_regions patterns, projected images, several "
            "material slots) into ONE material with a color image and a normal map on a new UV map. Run it before "
            "file_export: glTF and game engines cannot read procedural Blender materials. With `source` it bakes "
            "FROM that object instead: color, fine details (normal map) and roughness of a detailed original carried "
            "onto a light mesh lying on it (a net from mask_densify, a part_retopo result); a net takes its original "
            "automatically. Slow (about 0.5-2 min for 200k triangles at 2048): pass background=true, then job_wait.",
            {"properties": {
                "object": {"type": "string"},
                "source": {"type": "string",
                           "description": "bake from this object (the detailed original) instead of the object's own "
                                          "materials. Default for nets from mask_densify: the model they lie on"},
                "extrusion": {"type": "number", "exclusiveMinimum": 0,
                              "description": "with source: ray reach in m (default: measured from the gap)"},
                "size": {"type": "integer", "enum": [512, 1024, 2048, 4096], "default": 2048},
                "normal": {"type": "boolean", "default": True, "description": "also bake fine bumps to a normal map"},
                "roughness_map": {"type": "boolean", "default": True,
                                  "description": "bake per-region roughness (matte cloth vs. shiny parts)"},
                "ao": {"type": "number", "minimum": 0, "maximum": 1,
                       "description": "ambient occlusion strength darkened into the color image (0 = off). Default "
                                      "0.6, with source 0 (a generated original's texture is usually shaded already)"},
            }, "required": ["object"]},
            lambda a: _tex().texture_bake(project, **a), write=True, background=True,
            checkpoint_label=lambda a: f"Texture of {a['object']} baked",
        ),
        Tool(
            "regions_auto", "Find parts",
            "Split a model into named parts and store them on its faces, so you paint by name instead of guessing "
            "boxes. method body: head, torso, hips, arm.L/R, hand.L/R, leg.L/R, foot.L/R (from rig weights when "
            "rigged, else from the humanoid shape). method colors: clusters of the current texture/vertex colors "
            "(e.g. dark_green, brown), useful after texture_project to repaint what the photo shows. Returns each "
            "part with face count, bounds and mean color. Then: paint_regions {parts: [...]}, paint_at select=part.",
            {"properties": {
                "object": {"type": "string"},
                "method": {"type": "string", "enum": ["body", "colors"], "default": "body"},
                "count": {"type": "integer", "minimum": 2, "maximum": 12, "default": 6,
                          "description": "colors: number of clusters"},
                "smooth": {"type": "integer", "minimum": 0, "maximum": 6, "default": 2,
                           "description": "passes that remove speckles along part borders"},
            }, "required": ["object"]},
            lambda a: _regions().regions_auto(**a), write=True,
            checkpoint_label=lambda a: f"Parts of {a['object']} found",
        ),
        Tool(
            "paint_at", "Paint at click",
            "Repaint the spot the person clicked in the viewer: pass the annotation id (its point and object are "
            "used) or a point. select: auto (part from regions_auto when parts are stored, else connected = the whole "
            "same-material area around the click on multi-material models, else radius), part, connected, radius. "
            "Works on baked models too. Read the annotation context (part, color_part) and choose: e.g. boots = "
            "parts [foot.L, leg.L] with max [null, null, 0.3] and mirror_x. Adds or replaces a material named "
            "`name`; resolves the annotation. Re-run texture_bake afterwards.",
            {"properties": {
                "annotation": {"type": "string"}, "object": {"type": "string"},
                "point": {"type": "array", "items": {"type": "number"}, "minItems": 3, "maxItems": 3},
                "select": {"type": "string", "enum": ["auto", "part", "connected", "radius"], "default": "auto"},
                "parts": {"type": "array", "items": {"type": "string"},
                          "description": "part names to paint instead of the clicked part (select part)"},
                "parts_from": {"type": "string", "enum": ["auto", "user", "body", "colors", "both"],
                               "default": "auto",
                               "description": "which clicked part: auto = the part the person painted there, else "
                                              "the body part; colors = color cluster; both = body and color "
                                              "intersected"},
                "min": {"type": "array", "items": {"type": ["number", "null"]}, "minItems": 3, "maxItems": 3,
                        "description": "only faces inside this world box (null = unbounded)"},
                "max": {"type": "array", "items": {"type": ["number", "null"]}, "minItems": 3, "maxItems": 3},
                "radius": {"type": "number", "description": "meters (radius select); default from the annotation"},
                "mirror_x": {"type": "boolean", "default": False, "description": "also the same spot on the other side"},
                "name": {"type": "string", "description": "material/region name, e.g. Boots"},
                "colors": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 4},
                "pattern": {"type": "string", "enum": ["solid", "camo", "noise"], "default": "solid"},
                "scale": {"type": "number", "default": 8},
                "roughness": {"type": "number"}, "metallic": {"type": "number"},
                "resolve": {"type": "boolean", "default": True},
            }, "required": ["colors"]},
            lambda a: _regions().paint_at(project, **a), write=True,
            checkpoint_label=lambda a: f"Spot repainted ({a.get('name') or a.get('annotation') or 'point'})",
        ),
    ]
