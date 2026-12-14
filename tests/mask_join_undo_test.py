# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run with python3 -I -B tests/mask_join_undo_test.py. No Blender or user project."""
import sys
import tempfile
import types
from pathlib import Path
from unittest.mock import patch

package = types.ModuleType("chisel_mcp")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "chisel_mcp")]
sys.modules[package.__name__] = package
from chisel_mcp.project import Project


def test_join():
    with tempfile.TemporaryDirectory() as root:
        p = Project(root)
        fid = p.add_folder("Fixture", [0, 0, 0])["id"]
        originals = [p.add_mask(fid, name, "#777777", [[x, 0, 0], [x+1, 0, 0], [x, 1, 0]],
                                [[0, 1, 2]], face_groups=[x+1]) for x, name in enumerate("ABC")]
        target = originals[0]["id"]
        revisions = {m["id"]: m["created"] for m in originals}
        changes = {"verts": sum((m["verts"] for m in originals), []),
                   "faces": [[j, j+1, j+2] for j in (0, 3, 6)], "face_groups": [1, 2, 3]}
        joined = p.update_mask(target, changes, join_revisions=revisions)
        stamp = joined["changed"]
        try:
            p.update_mask(target, originals[0], expected_revision=revisions[target])
        except ValueError as error:
            assert "revision" in str(error)
        else:
            raise AssertionError("Stale save overwrote the join")
        assert Project(root).masks() == [joined]
        p.update_mask(target, {"face_groups": [3, 2, 1]}, expected_revision=stamp)
        try:
            p.undo_join(target, stamp)
        except ValueError:
            pass
        else:
            raise AssertionError("Object undo overwrote a newer edit")
        restored_edit = p.update_mask(target, {"face_groups": [1, 2, 3]})
        with patch("chisel_mcp.project.os.replace", side_effect=OSError("fixture")):
            try:
                p.undo_join(target, stamp)
            except OSError:
                pass
            else:
                raise AssertionError("Expected atomic save failure")
        assert Project(root).masks() == p.masks() == [restored_edit]
        restored = p.undo_join(target, stamp)["masks"]
        assert Project(root).masks() == restored
        assert [{k: v for k, v in row.items() if k != "changed"} for row in restored] == originals
        print("JOIN TRANSACTION OK: stale write, edit conflict, atomic failure and retry with 3 original IDs")


if __name__ == "__main__":
    test_join()
