# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run with python3 -I -B tests/mask_starter_undo_test.py."""
import sys
import tempfile
import types
from pathlib import Path
from unittest import TestCase, main

package = types.ModuleType("chisel_mcp")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "chisel_mcp")]
sys.modules[package.__name__] = package
from chisel_mcp.project import Project


class StarterUndo(TestCase):
    def test_sibling_mask_survives(self):
        with tempfile.TemporaryDirectory() as root:
            project = Project(root)
            fid = project.add_folder("Polygon", [0, 0, 0])["id"]
            triangle = ([[0,0,0],[1,0,0],[0,1,0]], [[0,1,2]])
            starter, sibling = [project.add_mask(fid, name, "#858687", *triangle, space=True,
                                                 face_groups=[group])
                                for name, group in [("Starter", 1), ("Other", 7)]]
            result = project.undo_starter(fid, starter["id"], starter["created"])
            self.assertFalse(result["folder_removed"])
            reopened = Project(root)
            self.assertEqual(reopened.masks(), [sibling])
            self.assertEqual([f["id"] for f in reopened.folders()], [fid])

    def test_cleanup(self):
        with tempfile.TemporaryDirectory() as root:
            project = Project(root)
            fid = project.add_folder("Polygon", [0, 0, 0])["id"]
            mesh = project.add_mask(fid, "Plane", "#858687", [[0,0,0],[1,0,0],[0,1,0]],
                                    [[0,1,2]], space=True, face_groups=[9])
            before = project.state_file.read_bytes()
            with self.assertRaisesRegex(ValueError, "revision"):
                project.undo_starter(fid, mesh["id"], "stale")
            self.assertEqual(project.state_file.read_bytes(), before)
            self.assertFalse(project.undo_starter(fid)["folder_removed"])
            self.assertEqual(project.masks(), [mesh])
            child = project.add_folder("Nested", [0,0,0], fid)
            self.assertFalse(project.undo_starter(fid, mesh["id"], mesh["created"])["folder_removed"])
            self.assertEqual(Project(root).folders()[1], child)
            empty = project.add_folder("Empty", [0,0,0])["id"]
            self.assertTrue(project.undo_starter(empty)["folder_removed"])
            self.assertEqual(len(Project(root).folders()), 2)


if __name__ == "__main__":
    main()
