# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: parts marked in a reference picture (head, hands, legs ... per view of a view sheet)."""

from .base import Tool, WRITE

KINDS = ["humanoid", "quadruped", "furniture", "vehicle", "face", "other"]
BOX = {"type": "array", "items": {"type": "number"}, "minItems": 4, "maxItems": 4,
       "description": "[x0, y0, x1, y1] in pixels of the reference picture, origin top left"}


def _store():
    from .. import refparts_store
    return refparts_store


def refparts_tools(app):
    return [
        Tool(
            "reference_parts_view", "Reference for part marking",
            "Step 1 of marking the parts of a reference picture (a view sheet: front, side, back, detail panels of "
            "hands, heads, paws ...): the picture with a pixel ruler and the separate shapes Chisel found, plus the "
            "label list and border rules for the kind. Then reference_parts_set.",
            {"properties": {
                "id": {"type": "string", "pattern": "^r\\d{4}$"},
                "kind": {"type": "string", "enum": KINDS, "description": "what the picture shows: the answer "
                                                                          "carries its part names and border rules"},
            }, "required": ["id"]},
            lambda a: _store().view(app, a["id"], a.get("kind")), direct=True,
        ),
        Tool(
            "reference_parts_set", "Mark parts in a reference",
            "Step 2: mark the views and give each part a rectangle or polygon. The smallest covering part wins. "
            "Polygons only take pixels they cover. A rectangle can also take unmarked pixels up to 4% of the view "
            "diagonal away. Rectangles and polygons labelled 'ignore' exclude the figure pixels they cover, "
            "with priority over all parts regardless of size or order. The masks describe the part in the picture. "
            "Returns the tinted picture to check, and warnings (left/right that does "
            "not fit the view, parts not marked, figure left unmarked). "
            "_L/_R are the figure's own sides: in a front view its left is on the image's right, in a back view on "
            "the left; side (camera at +X) shows its left side, left (camera at -X) its right side. Where a box "
            "cannot separate two parts (an arm in front of the body in a side view), give points (a polygon). "
            "Stored with the reference; the person sees and corrects it in the viewer. Replaces earlier parts.",
            {"properties": {
                "id": {"type": "string", "pattern": "^r\\d{4}$"},
                "kind": {"type": "string", "enum": KINDS, "description": "default kind for views without one"},
                "views": {"type": "array", "minItems": 1, "items": {"type": "object", "properties": {
                    "id": {"type": "string", "description": "short name, e.g. front, man_side; default v1, v2 ..."},
                    "view": {"type": "string", "enum": ["front", "back", "side", "left", "top", "bottom",
                                                        "three_quarter", "detail"]},
                    "box": BOX,
                    "kind": {"type": "string", "enum": KINDS},
                    "figure": {"type": "string", "description": "which thing, when one sheet shows several "
                                                                "(man, wolf, table)"},
                    "part": {"type": "string", "description": "a panel that shows only this part (hand_R, head, "
                                                              "paw_FL, top): no part boxes needed"},
                }, "required": ["view", "box"]}},
                "parts": {"type": "array", "items": {"type": "object", "properties": {
                    "view": {"type": "string", "description": "id of the view (or its number 1, 2 ...)"},
                    "label": {"type": "string"},
                    "box": BOX,
                    "points": {"type": "array", "items": {"type": "array", "items": {"type": "number"},
                                                          "minItems": 2, "maxItems": 2},
                               "minItems": 3, "description": "exact polygon in image pixels, without a proximity margin"},
                }, "required": ["view", "label"]}},
            }, "required": ["id", "views"]},
            lambda a: _set(app, a), annotations=WRITE, direct=True,
        ),
        Tool(
            "reference_parts_get", "Parts of a reference",
            "The parts marked in a reference picture (by an agent or the person): views, per part its view, label, "
            "pixel count, share of the figure, centroid and bounding box; outlines (polygons in image pixels) on "
            "request. Text only, cheap.",
            {"properties": {
                "id": {"type": "string", "pattern": "^r\\d{4}$"},
                "outlines": {"type": "boolean", "default": False},
            }, "required": ["id"]},
            lambda a: _store().get(app, a["id"], bool(a.get("outlines"))), direct=True,
        ),
    ]


def _set(app, a):
    result, picture = _store().store(app, a["id"], a["views"], a.get("parts") or [], a.get("kind"))
    return dict(_store().summary(result), id=a["id"]), picture
