# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Native Rig Studio evaluation. Only an explicit save commits a Blender version."""
import hashlib
import json
import math
import uuid

import bpy
from mathutils import Euler, Vector

from .animation import _to_local
from .ops.base import op_ctx
from .ops.owner import require_scene
from .ops.versions import checkpoint
from .rig_graph import check, ik_path, validate, vector

KEY = "chisel_rig_v1"


def _dispose(obj):
    data = obj.data
    bpy.data.objects.remove(obj, do_unlink=True)
    if data and not data.users:
        bpy.data.armatures.remove(data)


def _build(nodes):
    """One real bone per directed edge. Bone name = stable child id."""
    rig = bpy.data.objects.new("Chisel Rig", bpy.data.armatures.new("Chisel Rig"))
    try:
        bpy.context.scene.collection.objects.link(rig)
        rig.show_in_front = True
        bpy.context.view_layer.objects.active = rig
        with op_ctx():
            bpy.ops.object.mode_set(mode='EDIT')
            try:
                bones = rig.data.edit_bones
                for key, n in nodes.items():
                    if not n["parent"]:
                        continue
                    parent = nodes[n["parent"]]
                    bone = bones.new(key)
                    bone.head = parent["p"]
                    bone.tail = n["p"]
                    bone.use_deform = False
                    # Align local Z for native hinge IK when perpendicular to the link.
                    axis = Vector((0, 0, 0))
                    axis["XYZ".index(parent["axis"])] = 1
                    if abs(axis.dot((bone.tail-bone.head).normalized())) < .999:
                        bone.align_roll(axis)
                for bone in bones:
                    pid = nodes[bone.name]["parent"]
                    if nodes[pid]["parent"]:
                        bone.parent = bones[pid]
                        bone.use_connect = True
            finally:
                bpy.ops.object.mode_set(mode='OBJECT')
        for pb in rig.pose.bones:
            parent = nodes[nodes[pb.name]["parent"]]
            rot = Euler(tuple(map(math.radians, parent["angles"])), 'XYZ')
            pb.rotation_quaternion = _to_local(pb, rot.to_quaternion())
        bpy.context.view_layer.update()
        return rig
    except Exception:
        _dispose(rig)
        raise


def _solve(rig, nodes, goal):
    path = ik_path(nodes, goal["id"])
    target = bpy.data.objects.new("Rig target", None)
    try:
        bpy.context.scene.collection.objects.link(target)
        target.location = vector(goal["p"])
        for key in path:
            pb = rig.pose.bones[key]
            n = nodes[nodes[key]["parent"]]
            if n["kind"] == "hinge":
                pb.lock_ik_x = pb.lock_ik_y = True
                pb.use_ik_limit_z = True
                pb.ik_min_z, pb.ik_max_z = map(math.radians, (n["min"], n["max"]))
        constraint = rig.pose.bones[path[0]].constraints.new("IK")
        constraint.target = target
        constraint.chain_count = len(path)
        constraint.use_stretch = False
        bpy.context.view_layer.update()
        evaluated = rig.evaluated_get(bpy.context.evaluated_depsgraph_get())
        for key in path:
            pb = evaluated.pose.bones[key]
            # Undo the parent's evaluated transform and the rest rotation.
            rest = pb.bone.matrix_local.to_quaternion()
            q = pb.matrix.to_quaternion()
            if pb.parent:
                q = pb.parent.bone.matrix_local.to_quaternion() @ pb.parent.matrix.to_quaternion().inverted() @ q
            n = nodes[nodes[key]["parent"]]
            euler = (q @ rest.inverted()).to_euler("XYZ", Euler(tuple(map(math.radians, n["angles"]))))
            for i, axis in enumerate("XYZ"):
                a = math.degrees(euler[i])
                if n["kind"] == "hinge":
                    a = max(n["min"], min(n["max"], a)) if n["axis"] == axis else 0
                elif axis not in n["axes"]:
                    a = 0
                n["angles"][i] = max(-180, min(180, a))
    finally:
        bpy.data.objects.remove(target, do_unlink=True)


def _signature(rig):
    """Never replace a rig that has since been edited or bound externally."""
    bones = [(b.name, b.parent.name if b.parent else None, list(b.head_local), list(b.tail_local),
              list(b.matrix_local.to_quaternion()), b.use_deform, list(rig.pose.bones[b.name].matrix_basis.to_quaternion()),
              list(rig.pose.bones[b.name].location), list(rig.pose.bones[b.name].scale)) for b in rig.data.bones]
    return hashlib.sha256(str((bones, list(map(list, rig.matrix_world)))).encode()).hexdigest()


def _commit(project, rig, nodes, revision):
    scene = bpy.context.scene
    before = scene.get(KEY)
    previous = [o for o in scene.objects if revision and o.get(KEY) == revision]
    check(len(previous) == int(bool(revision)), "external")
    old = previous[0] if previous else None
    if old:
        check(old.type == 'ARMATURE' and old.parent is None and not old.children and not old.animation_data and
              not old.modifiers and set(old.keys()) <= {KEY} and not old.data.keys() and
              old.name in scene.collection.objects and _signature(old) == json.loads(before).get("signature") and
              old.users == 1 and old.data.users == 1 and not old.data.animation_data and not old.constraints and
              not any(pb.constraints for pb in old.pose.bones), "external")
        check(not any(getattr(m, 'object', None) == old for obj in scene.objects for m in obj.modifiers), "external")
    rev = uuid.uuid4().hex
    rig[KEY] = rev
    scene[KEY] = json.dumps({"revision": rev, "signature": _signature(rig), "nodes": list(nodes.values())}, allow_nan=False)
    if old:
        scene.collection.objects.unlink(old)
    try:
        meta = checkpoint(project, "Rig Studio", author="user", tool="viewer_rig", thumbnail=False)
    except Exception:
        if old:
            scene.collection.objects.link(old)
        if before is None:
            del scene[KEY]
        else:
            scene[KEY] = before
        raise
    if old:
        _dispose(old)
    return {"revision": rev, "version": meta["id"]}


def evaluate(project, data):
    require_scene(project)
    check(bpy.context.mode == 'OBJECT', 'mode')
    stored = json.loads(bpy.context.scene.get(KEY, '{"revision":"","nodes":[]}'))
    action = data.get("action")
    check(action in ("load", "preview", "save"))
    if action != "load":
        check(data.get("revision") == stored["revision"], "stale")
    nodes = validate(stored["nodes"] if action == "load" else data["nodes"])
    old_active = bpy.context.view_layer.objects.active
    old_name = old_active.name if old_active else ""
    # The project opener can leave the context without an active editor.
    # Avoid multi-object edit mode on unrelated armatures.
    old_selection = [o.name for o in bpy.context.view_layer.objects if o.select_get()]
    rig = None
    try:
        for name in old_selection:
            bpy.context.view_layer.objects[name].select_set(False)
        if data.get("goal") and action == "preview":
            trial = _build(nodes)
            try:
                _solve(trial, nodes, data["goal"])
            finally:
                _dispose(trial)
        rig = _build(nodes)
        positions = {key: list(rig.pose.bones[key].tail) if n["parent"] else n["p"] for key,n in nodes.items()}
        frames = {}
        for key, n in nodes.items():
            if n["parent"]:
                pb = rig.pose.bones[key]
                q = pb.matrix.to_quaternion() @ pb.bone.matrix_local.to_quaternion().inverted()
                frames[key] = [q.x, q.y, q.z, q.w]
            else:
                frames[key] = [0, 0, 0, 1]
        result = {"nodes": list(nodes.values()), "positions": positions,
                  "frames": frames, "revision": stored["revision"]}
        if stored.get("bound") or data.get("bind"):
            from .rig_binding import skin
            skin(project, stored, data, nodes, rig, result)
            return result
        if action == "save":
            result.update(_commit(project, rig, nodes, stored["revision"]))
            rig = None
        return result
    finally:
        if rig:
            _dispose(rig)
        for name in old_selection:
            if name in bpy.context.view_layer.objects:
                bpy.context.view_layer.objects[name].select_set(True)
        bpy.context.view_layer.objects.active = bpy.context.view_layer.objects.get(old_name)


def route(handler, data):
    from . import dispatch
    project = handler.app.project

    def call():
        check(project is handler.app.project and project.user_lock and
              data.get("scope") == project.reference_scope, "stale")
        return evaluate(project, data)
    try:
        result = dispatch.call(call, timeout=90)
    except Exception as error:
        message = str(error) if isinstance(error, ValueError) and str(error).startswith("rig:") else "rig:invalid"
        return handler._error(409, message)
    return handler._send(200, result)
