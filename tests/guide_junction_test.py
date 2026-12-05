# SPDX-License-Identifier: AGPL-3.0-or-later
"""Guide junction regression using the real guide store and its atomic JSON file, in a temporary project."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from chisel_mcp import guides
from chisel_mcp.project import Project


class GuideJunctionTest(unittest.TestCase):
    def test_shared_position_and_independent_geometry(self):
        with tempfile.TemporaryDirectory() as scratch:
            project = Project(scratch)
            left = guides.add(project, {"name": "free", "mode": "free", "points": [[0, 0, 0], [1, 0, 0]]})
            anchor = {"guide": left["id"], "index": 1, "position": [1, 0, 0]}
            right = guides.add(project, {"name": "surface", "points": [[1, 0, 0], [1, 1, 0]], "anchor": anchor})
            copy = guides.add(project, {"name": "snap", "points": [[1, 0, 0], [1, 2, 0]]})
            for edited, i, other, j in [(right, 0, left, 1), (left, 1, right, 0)]:
                records = {g["id"]: g for g in guides.all_guides(project)}
                before = records[edited["id"]]["points"]
                move = [dict(point) for point in before]
                move[i]["p"] = [1, 0, 0.125]
                saved = guides.update(project, edited["id"], {"expected": before, "points": move})
                project = Project(scratch)
                current = {g["id"]: g for g in guides.all_guides(project)}
                self.assertEqual(current[other["id"]]["points"][j]["p"], move[i]["p"])
                self.assertEqual(current[copy["id"]]["points"], copy["points"])
                self.assertEqual(current[left["id"]]["mode"], "free")
                self.assertEqual(current[right["id"]]["mode"], "surface")
                self.assertEqual(current[other["id"]]["points"][1-j], records[other["id"]]["points"][1-j])
                guides.update(project, edited["id"], {"expected": saved["points"], "points": before})
                self.assertEqual(guides.all_guides(project)[0]["points"][1]["p"], [1, 0, 0])
            with self.assertRaises(ValueError):
                guides.add(project, {"name": "stale", "points": [[0, 0, 0], [1, 0, 0]],
                                     "anchor": {**anchor, "position": [0, 2, 0]}})


if __name__ == "__main__":
    unittest.main(argv=[__file__])
