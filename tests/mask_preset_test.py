# SPDX-License-Identifier: AGPL-3.0-or-later
"""Atomic mask transaction regression. Run with python3 -I -B tests/mask_preset_test.py."""
import sys
import tempfile
import types
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

package = types.ModuleType("chisel_mcp")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "chisel_mcp")]
sys.modules[package.__name__] = package
from chisel_mcp.project import Project
from chisel_mcp.mask_preset import replace_patch


def test_transaction():
    with tempfile.TemporaryDirectory() as root:
        p = Project(root)
        folder = p.add_folder("Test", [0, 0, 0])["id"]
        piece = dict(verts=[[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces=[[0, 1, 2]],
                     face_groups=[3], mir=[0, 1, 2])
        target = p.add_mask(folder, "Base", "#cccccc", space=True, **piece)
        mid = target["id"]
        spec = dict(target=mid, revision=target["created"], patch=dict(piece, face_groups=[4]),
                    parts=[piece, piece, piece])

        def rejected(body, error=ValueError):
            old = deepcopy(p.state)
            data = p.state_file.read_bytes()
            try:
                replace_patch(p, body)
            except error:
                assert old == p.state and data == p.state_file.read_bytes()
            else:
                raise AssertionError("Unexpected change")

        rejected(dict(spec, parts=[piece, dict(piece, faces=[[0, 1, 8]])]))
        with patch.object(p, "_save", side_effect=OSError("disk")):
            rejected(spec, OSError)
        applied = replace_patch(p, spec)
        assert len(applied["added"]) == 3 and len(Project(root).masks()) == 4
        rejected(spec)
        # Undo a later ordinary edit: the revision changes but this is still the same result.
        current = p.update_mask(mid, dict(piece, face_groups=[4], cut_verts=[]))
        undo = dict(target=mid, revision=current["changed"], step=applied["step"])
        with patch.object(p, "_save", side_effect=OSError("disk")):
            rejected(undo, OSError)
        restored = replace_patch(p, undo)
        assert len(Project(root).masks()) == 1 and restored["mask"]["face_groups"] == [3]
        again = replace_patch(p, dict(target=mid, revision=restored["mask"]["changed"], step=restored["step"]))
        assert [m["id"] for m in again["added"]] == [m["id"] for m in applied["added"]]
        p.update_mask(again["added"][1]["id"], {"name": "Edited"})
        rejected(dict(target=mid, revision=again["mask"]["changed"], step=again["step"]))
        print("Preset transaction OK: failures, stale revision, undo/redo, modified part conflict")


def test_remap():
    with tempfile.TemporaryDirectory() as root:
        p = Project(root)
        fid = p.add_folder("Patch", [0, 0, 0])["id"]
        rows = [dict(type="bevel", edges=[[2, 3]], show=visible, width=.002, segments=2)
                for visible in (True, False)]
        m = p.add_mask(fid, "Patch", "#cccccc", [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
                       [[0, 1, 2, 3]], space=True, face_groups=[3], modifiers=rows)
        part = dict(verts=m["verts"][1:], faces=[[0, 1, 2]], face_groups=[3], mir=[0, 1, 2])
        req = dict(target=m["id"], revision=m["created"], patch=part, parts=[part])
        for bad in [None, [0, 1, 2], [1, 2, 2]]:
            try:
                replace_patch(p, dict(req, keep=bad))
            except ValueError:
                assert Project(root).masks() == [m]
            else:
                raise AssertionError("Invalid index map accepted")
        applied = replace_patch(p, dict(req, keep=[1, 2, 3]))
        assert Project(root).masks()[0]["modifiers"] == [dict(r, edges=[[1, 2]]) for r in rows]
        old = replace_patch(p, dict(target=m["id"], revision=applied["mask"]["changed"], step=applied["step"]))
        assert old["mask"]["modifiers"] == rows
        print("Preset modifiers OK: stale map rejected, hidden and visible remapped, undo")


if __name__ == "__main__":
    test_remap()
    test_transaction()
