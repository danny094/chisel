# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""The whole sheet: views and part boxes in, per part its pixels, outline and place out, plus the checks
(left/right against the view, parts missing in a human front or back view, figure left unmarked)."""

import math

import numpy as np

from ..segment_guides import GUIDES, guide_text
from .assign import assign
from .mask import foreground, own_figure
from .outline import outlines

VIEWS = ("front", "back", "side", "left", "top", "bottom", "three_quarter", "detail")
IGNORE = "ignore"  # a shape with this label excludes the foreground pixels it covers
# the figure's left is on the image's right in a front view, on its left in a back view; side (camera at +X) shows
# the figure's left side, left (camera at -X) its right side
LR_SIGN = {"front": 1, "back": -1}
NEAR_SIDE = {"side": "_L", "left": "_R"}


def _clip_box(box, w, h):
    x0, y0, x1, y1 = [float(v) for v in box]
    x0, x1 = sorted((x0, x1))
    y0, y1 = sorted((y0, y1))
    return [max(0, int(math.floor(x0))), max(0, int(math.floor(y0))), min(w, int(math.ceil(x1))),
            min(h, int(math.ceil(y1)))]


def _norm_view(v, i, w, h):
    view = v.get("view") or "front"
    if view not in VIEWS:
        raise ValueError(f"view '{view}': one of {', '.join(VIEWS)}")
    box = _clip_box(v.get("box") or [0, 0, w, h], w, h)
    if box[2] - box[0] < 4 or box[3] - box[1] < 4:
        raise ValueError(f"view {i + 1}: box too small")
    kind = v.get("kind") or None
    if kind is not None and kind not in GUIDES and kind != "other":
        raise ValueError(f"kind '{kind}': one of {', '.join(list(GUIDES) + ['other'])}")
    return {"id": str(v.get("id") or f"v{i + 1}"), "view": view, "box": box, "kind": kind,
            "figure": (v.get("figure") or None), "part": (v.get("part") or None)}


def _group_parts(parts, vs, w, h):
    by_id = {v["id"]: v for v in vs}
    by_id.update({str(i + 1): v for i, v in enumerate(vs)})
    grouped = {v["id"]: [] for v in vs}
    for p in parts or []:
        v = by_id.get(str(p.get("view", vs[0]["id"] if len(vs) == 1 else "")))
        if v is None:
            raise ValueError(f"part '{p.get('label')}': view '{p.get('view')}' unknown (ids: {[x['id'] for x in vs]})")
        label = str(p.get("label") or "").strip()
        if not label:
            raise ValueError("every part needs a label")
        box = p.get("box")
        if not box and p.get("points"):
            pts = np.array(p["points"], float)
            box = [pts[:, 0].min(), pts[:, 1].min(), pts[:, 0].max(), pts[:, 1].max()]
        if not box:
            raise ValueError(f"part '{label}': box or points missing")
        grouped[v["id"]].append({"label": label, "box": _clip_box(box, w, h), "points": p.get("points"),
                                 "ignore": label == IGNORE})
    return grouped


def _side_warning(v, p, cent, cx):
    side = "_L" if p["label"].endswith("_L") else "_R" if p["label"].endswith("_R") else None
    if not side or cx is None:
        return None
    x0, _, x1, _ = v["box"]
    sign = LR_SIGN[v["view"]] * (1 if side == "_L" else -1)
    if (cent[0] - cx) * sign >= -0.02 * (x1 - x0):
        return None
    other = p["label"][:-2] + ("_R" if side == "_L" else "_L")
    return (f"{v['id']} ({v['view']}): '{p['label']}' is on the image's {'left' if cent[0] < cx else 'right'}, where a "
            f"{v['view']} view shows the figure's {'right' if side == '_L' else 'left'} side. Should it be '{other}'?")


def _view_checks(v, vk, ps):
    guide = GUIDES.get(vk or "")
    if not (guide and vk == "humanoid" and v["view"] in ("front", "back") and not v["part"]):
        return []  # only a human seen from the front or back shows every part
    have = {p["label"] for p in ps if not p["ignore"]}
    out = []
    missing = [lb for lb in guide["labels"] if lb not in have]
    if missing:
        out.append(f"{v['id']} ({v['view']}): not marked: {', '.join(missing)}")
    unknown = sorted(have - set(guide["labels"]))
    if unknown:
        out.append(f"{v['id']}: labels not in the {vk} list: {', '.join(unknown)} (expected {', '.join(guide['labels'])})")
    return out


def segment(px, views, parts, kind=None, fg=None):
    """views: [{id?, view, box, kind?, figure?, part?}] (part: a detail panel that shows only this part);
    parts: [{view (id or number), label, box, points?}], label "ignore" for areas to leave out.
    fg: the figure mask when it is known better (BiRefNet), else the colour rule finds it.
    Returns (result, label image, [(view id, label)] for the label numbers)."""
    h, w = px.shape[:2]
    fg = foreground(px) if fg is None else fg
    vs = [_norm_view(v, i, w, h) for i, v in enumerate(views or [])]
    if not vs:
        raise ValueError("Give at least one view (its box on the picture and front/side/back ...).")
    grouped = _group_parts(parts, vs, w, h)
    labels = np.zeros((h, w), np.int16)
    names, out_views, out_parts, warnings = [], [], [], []
    for v in vs:
        x0, y0, x1, y1 = v["box"]
        area = int(own_figure(fg, v["box"]).sum())
        vk = v["kind"] or kind
        ps = grouped[v["id"]]
        if v["part"] and not any(not p["ignore"] for p in ps):  # a detail panel: its figure is that part
            ps = ps + [{"label": v["part"], "box": v["box"], "points": None, "ignore": False}]
        entry = dict(v, kind=vk, figure_px=area)
        out_views.append(entry)
        if area < 20:
            warnings.append(f"{v['id']} ({v['view']}): no figure inside the view box")
            continue
        if not ps:
            warnings.append(f"{v['id']} ({v['view']}): no parts marked")
            continue
        lab, sub, unmarked = assign(fg, v["box"], ps)
        entry["unmarked_px"] = int(unmarked.sum())
        if entry["unmarked_px"] > 0.02 * area:
            warnings.append(f"{v['id']} ({v['view']}): {round(100 * entry['unmarked_px'] / area)} % of the figure is in "
                            "no box and stays unmarked (a part not marked? or put an 'ignore' box on it)")
        cx = x0 + float(np.median(np.nonzero(sub)[1])) if v["view"] in LR_SIGN else None
        for k, p in enumerate(ps, 1):
            m = lab == k
            n = int(m.sum())
            if p["ignore"]:
                entry["ignored_px"] = entry.get("ignored_px", 0) + n
                continue
            if not n:
                warnings.append(f"{v['id']}: '{p['label']}' covers no figure pixels")
                continue
            names.append((v["id"], p["label"]))
            labels[y0:y1, x0:x1][m] = len(names)
            ys, xs = np.nonzero(m)
            cent = [round(x0 + float(xs.mean()), 1), round(y0 + float(ys.mean()), 1)]
            item = {"view": v["id"], "label": p["label"], "box": p["box"], "px": n, "share": round(n / area, 4),
                    "centroid": cent,
                    "bbox": [int(x0 + xs.min()), int(y0 + ys.min()), int(x0 + xs.max() + 1), int(y0 + ys.max() + 1)],
                    "outline": outlines(m, x0, y0)}
            if p.get("points"):
                item["points"] = [[round(float(a), 1), round(float(b), 1)] for a, b in p["points"]]
            if p["label"][-2:] in ("_L", "_R") and v["view"] in NEAR_SIDE and p["label"][-2:] != NEAR_SIDE[v["view"]]:
                item["far_side"] = True  # seen past the body: partly hidden
            out_parts.append(item)
            note = _side_warning(v, p, cent, cx)
            if note:
                warnings.append(note)
        ignores = [{"view": v["id"], "box": p["box"], **({"points": p["points"]} if p.get("points") else {})}
                   for p in ps if p["ignore"]]
        if ignores:
            entry["ignore"] = ignores
        warnings += _view_checks(v, vk, ps)
    result = {"size": [w, h], "kind": kind, "views": out_views, "parts": out_parts, "warnings": warnings}
    # Keep editable shapes even if they currently cover no figure pixels or are fully ignored.
    result["markings"] = [dict(view=vid, label=p["label"], box=p["box"], points=p["points"])
                          for vid, marks in grouped.items() for p in marks]
    return result, labels, names


def view_guide(kind=None):
    return (guide_text(kind) + " Views: one box per figure or panel with view = front, back, side (camera at +X: "
            "shows the figure's LEFT side), left (shows its RIGHT side), top, bottom, three_quarter or detail. A "
            "panel that shows only one part (a hand, a head, a paw, a table top) gets part = that label and needs "
            "no part boxes. Several things on one sheet (a man, a wolf, a table) get their own figure name and "
            "kind per view. In an overlap the smallest covering part wins. Polygons only take the pixels they "
            "cover. A rectangle can also take unmarked pixels up to 4% of the view diagonal away. A rectangle or "
            "polygon labelled 'ignore' has priority inside its own shape, regardless of size or order. "
            "The masks say what a part looks like; where a 3D model is cut is decided later.")
