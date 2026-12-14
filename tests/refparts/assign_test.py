# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Run with NumPy and Pillow. Optionally pass the source and test-sheet directories."""
import json
import sys
import types
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
source = Path(sys.argv.pop(1)) if len(sys.argv) > 1 else ROOT.parents[1] / "chisel_mcp"
fixtures = Path(sys.argv.pop(1)) if len(sys.argv) > 1 else ROOT

# Load the pure Python/NumPy modules without running the add-on's Blender entry point.
package = types.ModuleType("_chisel_under_test")
package.__path__ = [str(source)]
sys.modules[package.__name__] = package
from _chisel_under_test.refparts import segment
from _chisel_under_test.refparts.assign import assign, polygon_mask
from _chisel_under_test.refparts.mask import own_figure
from _chisel_under_test.refparts.sheet import _group_parts, _norm_view

VIEW = (0, 0, 100, 100)
TRIANGLE = [(20, 20), (40, 20), (20, 40)]


class AssignTest(unittest.TestCase):
    def setUp(self):
        self.fg = np.ones((100, 100), dtype=bool)
        self.fg[22, 22] = False

    def test_ignore_rectangle_of_either_order(self):
        mark = {"box": [25, 25, 30, 30]}
        ignore = {"box": [20, 20, 40, 40], "ignore": True}
        for parts in ([mark, ignore], [ignore, mark]):
            with self.subTest(parts=parts):
                lab, _, gap = assign(self.fg, VIEW, parts)
                mask = lab == parts.index(ignore) + 1
                self.assertEqual(mask.sum(), 399)
                self.assertTrue(mask[26, 26])
                self.assertTrue(mask[26, 22])  # the small rectangle's near rule also reaches here
                self.assertFalse(mask[26, 19])
                self.assertTrue(gap[26, 19])
                self.assertFalse(gap[26, 26])
                self.assertEqual(lab[22, 22], 0)

    def test_ignore_polygon_only_its_coverage(self):
        rect = {"box": [20, 20, 24, 40]}
        triangle = {"box": [20, 20, 40, 40], "points": TRIANGLE, "ignore": True}
        for parts in ([rect, triangle], [triangle, rect]):
            with self.subTest(parts=parts):
                lab, _, gap = assign(self.fg, VIEW, parts)
                self.assertEqual((lab == parts.index(triangle) + 1).sum(), 189)
                self.assertEqual(lab[23, 23], parts.index(triangle) + 1)
                self.assertFalse(gap[23, 23])
                self.assertEqual(lab[38, 23], parts.index(rect) + 1)
                self.assertEqual(lab[21, 19], parts.index(rect) + 1)  # still within the rectangle's reach

    def test_triangle_does_not_claim_its_bounding_box_corner(self):
        tri = {"box": [20, 20, 40, 40], "points": TRIANGLE}
        lab, _, gap = assign(self.fg, VIEW, [tri])
        self.assertEqual((lab == 1).sum(), 189)
        self.assertEqual(lab[21, 21], 1)
        self.assertTrue(gap[38, 38])
        self.assertTrue(gap[21, 19])

    def test_rectangle_reach_and_existing_overlap_rules(self):
        a = {"box": [20, 20, 24, 24]}
        b = {"box": [21, 21, 23, 23]}
        lab, _, gap = assign(self.fg, VIEW, [a, b, dict(b)])
        self.assertEqual(lab[21, 21], 2)
        self.assertEqual(lab[21, 15], 1)  # 5 px, below 4% * hypot(100,100)
        self.assertTrue(gap[21, 14])       # 6 px, above threshold

    def test_eight_recorded_sheets(self):
        files = sorted((fixtures / "agent").glob("*.json"))
        self.assertEqual(len(files), 8)
        for f in files:
            with self.subTest(sheet=f.stem):
                marks = json.loads(f.read_bytes())
                with Image.open(fixtures / "gold_silhouette" / (f.stem + ".png")) as im:
                    fg = np.asarray(im.convert("L")) > 127
                with Image.open(fixtures / "samples" / (f.stem + ".png")) as im:
                    px = np.asarray(im.convert("RGB").resize((fg.shape[1], fg.shape[0])))
                result, labels, names = segment(px, **marks, fg=fg)
                ordered = sorted(marks["parts"], key=lambda p: p["label"] != "ignore")
                first, first_labels, first_names = segment(px, **dict(marks, parts=ordered), fg=fg)
                self.assertEqual(names, first_names)
                np.testing.assert_array_equal(labels, first_labels)
                self.assertEqual(result["parts"], first["parts"])
                h, w = fg.shape
                views = [_norm_view(v, i, w, h) for i, v in enumerate(marks["views"])]
                groups = _group_parts(marks["parts"], views, w, h)
                for view in result["views"]:
                    box = view["box"]
                    x0, y0, x1, y1 = box
                    sub = own_figure(fg, box)
                    ignored = np.zeros_like(sub)
                    ps = groups[view["id"]]
                    for part in ps:
                        if not part["ignore"]:
                            continue
                        if part["points"]:
                            ignored |= polygon_mask(part["points"], x0, y0, x1-x0, y1-y0)
                        else:
                            a, b, c, d = part["box"]
                            ignored[max(0,b-y0):max(0,d-y0), max(0,a-x0):max(0,c-x0)] = True
                    self.assertEqual(view.get("ignored_px", 0), int((ignored & sub).sum()))
                    if "unmarked_px" in view:
                        assigned = sum(p["px"] for p in result["parts"] if p["view"] == view["id"])
                        self.assertEqual(assigned + view.get("ignored_px", 0) + view["unmarked_px"], int(sub.sum()))
                    lab, _, _ = assign(fg, box, ps)
                    for i, part in enumerate(ps, 1):
                        if part["points"]:
                            cover = polygon_mask(part["points"], x0, y0, x1-x0, y1-y0)
                            self.assertFalse(np.any((lab == i) & ~cover))
                counts = tuple(sum(v.get(k, 0) for v in result["views"])
                               for k in ("figure_px", "ignored_px", "unmarked_px"))
                print(f"{f.stem}: {len(result['views'])} views, figure/ignored/unmarked={counts}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
