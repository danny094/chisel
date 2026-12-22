# SPDX-License-Identifier: AGPL-3.0-or-later
"""Keep glTF's mesh.validate() off the original, including unrigged meshes."""
from contextlib import contextmanager, ExitStack

import bpy

from .base import ToolError, ensure_object_mode, op_ctx


@contextmanager
def preserve_context():
    layer = bpy.context.view_layer
    active = layer.objects.active
    mode = active.mode if active else 'OBJECT'
    selected = [(o, o.select_get()) for o in layer.objects]
    try:
        ensure_object_mode()
        yield
    finally:
        for obj, was_selected in selected:
            if obj.select_get() != was_selected:
                obj.select_set(was_selected)
        layer.objects.active = active
        if active and active.mode != mode:
            with op_ctx():
                bpy.ops.object.mode_set(mode=mode)


def _remove_copies(copies):
    if not copies:
        return
    # The evaluated export mesh can retain a counted reference even when
    # no persistent ID uses the copy. Never remove anything outside this set.
    users = bpy.data.user_map(subset=set(copies))
    for mesh in copies:
        if not users.get(mesh):
            bpy.data.meshes.remove(mesh, do_unlink=True)


def export_glb(path, *, names=None, preview=False):
    with op_ctx(), preserve_context(), ExitStack() as cleanup:
        copies = {}
        cleanup.callback(_remove_copies, copies.values())
        layer = bpy.context.view_layer
        if names:
            for obj in layer.objects:
                obj.select_set(obj.name in names)
        # Keep object identity, hierarchy, rig, visibility and instancing.
        # Swap back every user before inspecting the temporary data-blocks.
        for obj in list(bpy.context.scene.objects):
            if obj.type != 'MESH':
                continue
            original = obj.data
            if original not in copies:
                copies[original] = original.copy()
            cleanup.callback(setattr, obj, 'data', original)
            obj.data = copies[original]
            if obj.data != copies[original]:
                raise ToolError("Cannot isolate mesh for GLB export")
        layer.update()
        options = dict(use_visible=True, export_yup=True, export_animations=True) if preview else {}
        # Export the saved joint transforms as initial glTF node TRS.
        # Blender still derives inverse bind matrices from the rest bones.
        if any(o.type == 'MESH' and (not names or o.name in names)
               and any(md.type == 'ARMATURE' and md.object and md.object.get("chisel_rig_v1")
                       for md in o.modifiers) for o in layer.objects):
            options["export_rest_position_armature"] = False
        status = bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB',
                                           use_selection=bool(names), export_apply=True, **options)
        if 'FINISHED' not in status:
            raise ToolError("Blender did not export the GLB")
