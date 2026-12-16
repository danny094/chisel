# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run with blender -b --factory-startup --python-exit-code 1 --python tests/mask_bevel_collapse_test.py."""
from math import cos, hypot, pi, sin
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from chisel_mcp import mask_bevel
from chisel_mcp.project import Project


def frame(width):
    # 8 mm deep; the first side-wall split is 13.6 mm from each corner.
    ring = [(34, 34), (-34, 34), (-34, 20.4), (-34, -20.4),
            (-34, -34), (34, -34), (34, -20.4), (34, 20.4)]
    verts = [[x / 1000, y / 1000, z] for z in (0, .008) for x, y in ring]
    faces = [list(reversed(range(8))), list(range(8, 16))]
    for a in range(8):
        b = (a + 1) % 8
        faces.append([a, b, b + 8, a + 8])
    # A pre-existing, independent collinear triangle must survive untouched.
    verts.extend([[.1, 0, 0], [.11, 0, 0], [.12, 0, 0]])
    faces.append([16, 17, 18])
    edges = [[i, i + 8] for i in (0, 1, 4, 5)]
    return {"verts": verts, "faces": faces, "face_groups": list(range(1, len(faces) + 1)),
            "modifiers": [{"type": "bevel", "width": width / 1000, "segments": 12, "edges": edges}]}


class BevelCollapseTest(unittest.TestCase):
    def test_retained_quads_and_existing_defect(self):
        for width, count in [(33.8, 4), (13.599, 4), (13.59, 0)]:
            with self.subTest(width=width):
                cage = frame(width)
                result = mask_bevel.bevel_cage(cage)
                result["verts"], _, _ = Project._check_net(result["verts"], result["faces"], result["mir"])
                bad = mask_bevel.collapsed_faces(cage, result)
                self.assertEqual(len(bad), count)
                self.assertFalse(set(bad).intersection(result["bevel_faces"]))
                self.assertNotIn(result["fmap"][-1], bad)

    def test_round_bore_entry_flares_outward(self):
        # Two planar N-gons surround a circular bore through a 2 mm plate.
        sides = 32
        corners = [(10, 10), (-10, 10), (-10, -10), (10, -10)]
        angles = [pi / 4 + 2 * pi * i / sides for i in range(sides)]
        outline = corners + [(4 * cos(a), 4 * sin(a)) for a in angles]
        layer = len(outline)
        verts = [[x / 1000, y / 1000, z] for z in (0, -.002) for x, y in outline]
        rim = list(range(4, layer))
        front = [[0, 1, 2] + rim[16::-1], [2, 3, 0] + [rim[0]] + rim[:15:-1]]
        faces = front + [[v + layer for v in reversed(f)] for f in front]
        edges = list(zip(rim, rim[1:] + rim[:1]))
        for a, b in edges:
            faces.append([a, b, b + layer, a + layer])
        for a in range(4):
            b = (a + 1) % 4
            faces.append([b, a, a + layer, b + layer])
        mask = {"verts": verts, "faces": faces,
                "modifiers": [{"type": "bevel", "width": .0003, "segments": 4, "edges": edges}]}
        for only in (None, 0):
            with self.subTest(only=only):
                result = mask_bevel.bevel_cage(mask, only=only)
                stored, _, _ = Project._check_net(result["verts"], result["faces"], result["mir"])
                entry = [1000 * hypot(x, y) for x, y, z in stored if z == 0 and hypot(x, y) < .005]
                self.assertEqual(len(entry), sides)
                self.assertTrue(all(4.29 <= radius <= 4.32 for radius in entry), entry)
                self.assertEqual(len(result["bevel_faces"]), 4 * sides)

    def test_new_collinear_face_with_distinct_ids_and_positions(self):
        points = [[0, 0, 0], [.01, 0, 0], [.02, 0, 0], [0, .01, 0]]
        cage = {"verts": points, "faces": [[0, 1, 3]]}
        result = {"verts": points, "faces": [[0, 1, 3], [0, 1, 2]], "vmap": list(range(4)),
                  "fmap": [0], "ambiguous_f": []}
        self.assertEqual(mask_bevel.collapsed_faces(cage, result), [1])


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(BevelCollapseTest)
    if not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful():
        raise AssertionError("Bevel collapse regression")
