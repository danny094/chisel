# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run inside the isolated Blender test server on a disposable standalone blob."""
from unittest.mock import patch


def check_part_guards(project, obj):
    import bpy
    from chisel_mcp import sculpt_transform as st

    query = dict(scope=project.reference_scope, version=project.state["active"], object=obj.name)
    before = st.transform(project, query, False)
    original = obj.matrix_world.copy()
    moved = dict(before, origin=[.1, .2, .3])

    def rejected(data, reason):
        try:
            st.transform(project, data, True)
        except ValueError as exc:
            assert str(exc) == reason, exc
        else:
            raise AssertionError("Unexpected write")
        assert project.state["active"] == query["version"] and obj.matrix_world == original

    rejected(dict(moved, revision="old"), "stale-part")
    rejected(dict(moved, uid="other"), "stale-part")
    rejected(dict(moved, version="old"), "stale-part")
    rejected(dict(moved, scale=0), "invalid-part-transform")
    rejected(dict(moved, scale=.5), "invalid-part-transform")
    with patch.object(st.sculpt_threads, "load", return_value={"nodes": [{"part": obj.name}]}):
        rejected(moved, "bound-part")
    with patch.object(project, "masks", return_value=[{"verts": [[0, 0, 0]]}]):
        rejected(moved, "bound-part")
    child = bpy.data.objects.new("Strand guard test", None)
    try:
        bpy.context.scene.collection.objects.link(child)
        child["chisel_strand_source"] = obj.name
        rejected(moved, "bound-part")
        del child["chisel_strand_source"]
        child.parent = obj
        rejected(moved, "bound-part")
    finally:
        bpy.data.objects.remove(child, do_unlink=True)
    with patch.object(st, "checkpoint", side_effect=OSError("test failure")):
        try:
            st.transform(project, moved, True)
        except OSError:
            pass
        else:
            raise AssertionError("Failed write accepted")
    assert before == st.transform(project, query, False)
