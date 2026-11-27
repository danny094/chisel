# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Simple character rigging and procedural walk cycles for humanoid meshes (T-pose or A-pose, facing -Y)."""

import math

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

from .blender_ops import ToolError, ensure_object_mode, get_object, link_object, op_ctx, r3, scene, world_bbox

# bone: (parent, head, tail) in fractions; resolved against the measured body below
LEGS = ("thigh", "shin", "foot")
ARMS = ("upper_arm", "forearm", "hand")


def _measure(obj):
    """Height, ground, center, arm line height and arm reach from the mesh itself."""
    mw = obj.matrix_world
    co = np.array([tuple(mw @ v.co) for v in obj.data.vertices])
    lo, hi = co.min(0), co.max(0)
    height = float(hi[2] - lo[2])
    center = (lo + hi) / 2
    half_span = max(hi[0] - center[0], center[0] - lo[0])
    far = co[np.abs(co[:, 0] - center[0]) > half_span * 0.6]  # hands/forearms
    arm_z = float(np.median(far[:, 2])) if len(far) > 20 else lo[2] + height * 0.8
    t_pose = bool((arm_z - lo[2]) > height * 0.6)
    return {"lo": lo, "hi": hi, "h": height, "c": center, "span": half_span, "arm_z": arm_z, "t_pose": t_pose,
            "front_y": float(np.percentile(co[:, 1], 5))}


def measure_facing(co):
    """-1 if the character faces -Y, +1 if it faces +Y (toes reach further than heels)."""
    z0, h = co[:, 2].min(), np.ptp(co[:, 2])
    sole = co[co[:, 2] < z0 + h * 0.03]
    ankle = co[(co[:, 2] > z0 + h * 0.06) & (co[:, 2] < z0 + h * 0.10)]
    if len(sole) < 10 or len(ankle) < 10:
        return -1
    a = float(np.median(ankle[:, 1]))
    reach_minus = a - float(np.percentile(sole[:, 1], 2))
    reach_plus = float(np.percentile(sole[:, 1], 98)) - a
    return -1 if reach_minus >= reach_plus else 1


def biped_bones(obj, facing="-Y"):
    """{bone: (parent, head, tail)} in world space fitted to a humanoid mesh, plus the body measurements."""
    m = _measure(obj)
    h, lo, c = m["h"], m["lo"], m["c"]
    z = lambda f: lo[2] + h * f  # noqa: E731
    x0, y0 = c[0], c[1]
    fy = 1 if str(facing).upper() == "+Y" else -1  # Chisel convention: characters face -Y
    leg_x = h * 0.055
    sh_x = h * 0.09
    if m["t_pose"]:
        az = m["arm_z"]
        elbow, wrist, tip = sh_x + (m["span"] - sh_x) * 0.42, sh_x + (m["span"] - sh_x) * 0.8, m["span"] * 0.98
        arm = {"upper_arm": ((sh_x, az), (elbow, az)), "forearm": ((elbow, az), (wrist, az)),
               "hand": ((wrist, az), (tip, az))}
    else:  # A-pose / arms down: approximate along the body side
        top, el, wr = z(0.81), z(0.62), z(0.47)
        arm = {"upper_arm": ((sh_x, top), (sh_x * 1.35, el)), "forearm": ((sh_x * 1.35, el), (sh_x * 1.5, wr)),
               "hand": ((sh_x * 1.5, wr), (sh_x * 1.55, z(0.40)))}
    bones = {
        "root": (None, (x0, y0, lo[2]), (x0, y0, z(0.08))),
        "hips": ("root", (x0, y0, z(0.50)), (x0, y0, z(0.58))),
        "spine": ("hips", (x0, y0, z(0.58)), (x0, y0, z(0.70))),
        "chest": ("spine", (x0, y0, z(0.70)), (x0, y0, z(0.81))),
        "neck": ("chest", (x0, y0, z(0.81)), (x0, y0, z(0.87))),
        "head": ("neck", (x0, y0, z(0.87)), (x0, y0, z(1.0))),
    }
    for side, sx in (("L", 1), ("R", -1)):
        bones[f"thigh.{side}"] = ("hips", (x0 + sx * leg_x, y0, z(0.50)),
                                  (x0 + sx * leg_x, y0 + fy * h * 0.005, z(0.27)))
        bones[f"shin.{side}"] = (f"thigh.{side}", (x0 + sx * leg_x, y0 + fy * h * 0.005, z(0.27)),
                                 (x0 + sx * leg_x, y0 - fy * h * 0.01, z(0.05)))
        bones[f"foot.{side}"] = (f"shin.{side}", (x0 + sx * leg_x, y0 - fy * h * 0.01, z(0.05)),
                                 (x0 + sx * leg_x, y0 + fy * h * 0.08, z(0.01)))
        bones[f"shoulder.{side}"] = ("chest", (x0 + sx * h * 0.02, y0, z(0.80)), (x0 + sx * sh_x, y0, arm["upper_arm"][0][1]))
        parent = f"shoulder.{side}"
        for part in ARMS:
            (hx, hz), (tx, tz) = arm[part]
            bones[f"{part}.{side}"] = (parent, (x0 + sx * hx, y0, hz), (x0 + sx * tx, y0, tz))
            parent = f"{part}.{side}"
    return bones, m, fy


def rig_biped(object, name=None, group=None, facing="-Y"):
    """Create a humanoid armature fitted to the mesh and bind it with automatic weights."""
    ensure_object_mode()
    obj = get_object(object, mesh=True)
    if any(m.type == "ARMATURE" for m in obj.modifiers):
        raise ToolError(f"{obj.name} is already rigged")
    bones, m, fy = biped_bones(obj, facing)
    h = m["h"]

    rig_name = name or f"{obj.name}_Rig"
    data = bpy.data.armatures.new(rig_name)
    rig = bpy.data.objects.new(rig_name, data)
    link_object(rig, group or (obj.users_collection[0].name if obj.users_collection[0] != scene().collection else None))
    bpy.context.view_layer.objects.active = rig
    with op_ctx():
        bpy.ops.object.mode_set(mode="EDIT")
        for bname, (parent, head, tail) in bones.items():
            eb = data.edit_bones.new(bname)
            eb.head, eb.tail = Vector(head), Vector(tail)
            eb.roll = 0.0
            if parent:
                eb.parent = data.edit_bones[parent]
                eb.use_connect = (Vector(head) - data.edit_bones[parent].tail).length < 1e-4
        bpy.ops.object.mode_set(mode="OBJECT")
    data.bones["root"].use_deform = False

    # automatic (heat) weights, envelope fallback for meshes heat weighting cannot handle
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    obj.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    method = "automatic"
    with op_ctx():
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    if not obj.vertex_groups or _unweighted_share(obj) > 0.2:
        method = "envelope"
        obj.vertex_groups.clear()
        with op_ctx():
            bpy.ops.object.parent_set(type="ARMATURE_ENVELOPE")
    rig["chisel_facing"] = fy
    rig.data.display_type = "STICK"
    rig.show_in_front = True
    return {"rig": rig.name, "mesh": obj.name, "bones": len(bones), "weights": method, "t_pose": m["t_pose"],
            "facing": "-Y" if fy < 0 else "+Y",
            "unweighted_share": round(_unweighted_share(obj), 3), "height": round(h, 3)}


def _unweighted_share(obj):
    me = obj.data
    if not len(me.vertices):
        return 1.0
    empty = sum(1 for v in me.vertices if not any(g.weight > 0.01 for g in v.groups))
    return empty / len(me.vertices)


# ---------------------------------------------------------------- walk
def _world_rot(axis, deg):
    return Quaternion(Vector(axis), math.radians(deg))


def _to_local(bone, q_world):
    """Rotation expressed in armature space -> pose-bone basis (relative to rest)."""
    rest = bone.bone.matrix_local.to_quaternion()
    return rest.inverted() @ q_world @ rest


def animate_walk(rig, name="Walk", frames=24, leg_swing_deg=28.0, knee_deg=45.0, arm_swing_deg=22.0,
                 arms_down_deg=72.0, bounce=0.025, lean_deg=4.0, keys=8, root_motion=False):
    ensure_object_mode()
    arm = get_object(rig)
    if arm.type != "ARMATURE":
        raise ToolError(f"{rig} is not an armature (use rig_biped first)")
    pb = arm.pose.bones
    needed = ["hips", "spine", "thigh.L", "thigh.R", "shin.L", "shin.R", "upper_arm.L", "upper_arm.R", "forearm.L",
              "forearm.R"]
    missing = [b for b in needed if b not in pb]
    if missing:
        raise ToolError(f"Rig misses bones {missing}; animate_walk expects a rig from rig_biped")
    frames = max(8, int(frames))
    if arm.animation_data and arm.animation_data.action:
        arm.animation_data.action = None  # start a fresh action; the old one stays in the file
    for b in pb:
        b.rotation_mode = "QUATERNION"
        b.rotation_quaternion = (1, 0, 0, 0)
        b.location = (0, 0, 0)
    t_pose_arms = abs(arm.data.bones["upper_arm.L"].vector.normalized().z) < 0.5
    fy = arm.get("chisel_facing", -1)  # forward = fy * Y; legs swing toward it
    fwd = -fy  # rotation sign: negative X-rotation moves a hanging leg toward -Y

    for k in range(keys + 1):
        t = k / keys
        frame = 1 + t * frames
        phase = 2 * math.pi * t
        for side, offset, sx in (("L", 0.0, 1), ("R", math.pi, -1)):
            p = phase + offset
            swing = -leg_swing_deg * math.cos(p) * fwd      # leg toward the facing side at t=0
            knee = (knee_deg * max(0.0, -math.sin(p)) + knee_deg * 0.12) * fwd  # bend backward, never straight
            pb[f"thigh.{side}"].rotation_quaternion = _to_local(pb[f"thigh.{side}"], _world_rot((1, 0, 0), swing))
            pb[f"shin.{side}"].rotation_quaternion = _to_local(pb[f"shin.{side}"], _world_rot((1, 0, 0), knee))
            if f"foot.{side}" in pb:
                pb[f"foot.{side}"].rotation_quaternion = _to_local(pb[f"foot.{side}"],
                                                                   _world_rot((1, 0, 0), -swing * 0.5 - knee * 0.3))
            # (signs already carry the facing)
            arm_swing = arm_swing_deg * math.cos(p) * fwd    # opposite to the leg on the same side
            down = _world_rot((0, 1, 0), sx * arms_down_deg) if t_pose_arms else Quaternion()
            q = _world_rot((1, 0, 0), arm_swing) @ down
            pb[f"upper_arm.{side}"].rotation_quaternion = _to_local(pb[f"upper_arm.{side}"], q)
            elbow = _world_rot((1, 0, 0), (-12 - 8 * max(0.0, math.cos(p))) * fwd)
            pb[f"forearm.{side}"].rotation_quaternion = _to_local(pb[f"forearm.{side}"], elbow)
            for bone in (f"thigh.{side}", f"shin.{side}", f"foot.{side}", f"upper_arm.{side}", f"forearm.{side}"):
                if bone in pb:
                    pb[bone].keyframe_insert("rotation_quaternion", frame=frame)
        pb["hips"].location = (0, 0, 0)
        hips = pb["hips"]
        # bounce: lowest at foot contact (t=0, 0.5); hips are Y-up in bone space, so move along bone Y
        hips.location = Vector((0, -bounce * math.cos(2 * phase), 0))
        hips.keyframe_insert("location", frame=frame)
        hips.rotation_quaternion = _to_local(hips, _world_rot((0, 0, 1), 5 * math.cos(phase)))
        hips.keyframe_insert("rotation_quaternion", frame=frame)
        spine = pb["spine"]
        spine.rotation_quaternion = _to_local(spine, _world_rot((1, 0, 0), -lean_deg * fwd) @
                                              _world_rot((0, 0, 1), -6 * math.cos(phase)))
        spine.keyframe_insert("rotation_quaternion", frame=frame)

    stride = 0.0
    if root_motion and "root" in pb:
        # move forward exactly as far as the feet travel, so planted feet stay on the ground
        scene().frame_set(1)
        left = (arm.matrix_world @ pb["foot.L"].head).y if "foot.L" in pb else 0.0
        right = (arm.matrix_world @ pb["foot.R"].head).y if "foot.R" in pb else 0.0
        stride = abs(left - right)
        root = pb["root"]
        rest = root.bone.matrix_local.to_quaternion()
        for frame, dist in ((1, 0.0), (1 + frames, 2 * stride)):
            root.location = rest.inverted() @ Vector((0, fy * dist, 0))
            root.keyframe_insert("location", frame=frame)
    action = arm.animation_data.action
    old = bpy.data.actions.get(name)
    if old is not None and old != action and old.users <= (1 if old.use_fake_user else 0):
        bpy.data.actions.remove(old)  # a leftover from an earlier run would end up in the glTF as a second clip
    action.name = name
    action.use_fake_user = True
    for fc in _fcurves(action):
        root_track = fc.data_path.startswith('pose.bones["root"].location')
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR" if root_track else "BEZIER"
        mod = fc.modifiers.new("CYCLES")
        if root_track:  # keep walking instead of jumping back
            mod.mode_before = mod.mode_after = "REPEAT_OFFSET"
    sc = scene()
    sc.frame_start, sc.frame_end = 1, frames
    sc.render.fps = 24
    return {"rig": arm.name, "action": action.name, "frames": frames, "seconds": round(frames / 24, 2),
            "loop": True, "facing": "-Y" if fy < 0 else "+Y",
            "root_motion": bool(root_motion), "meters_per_cycle": round(2 * stride, 3) if root_motion else 0,
            "note": ("Walks forward (root motion)." if root_motion else
                     "In place: the standing foot slides back like on a treadmill (normal for game loops).")}


def _fcurves(action):
    curves = getattr(action, "fcurves", None)
    if curves is not None and len(curves):
        return list(curves)
    out = []  # Blender 5 layered actions
    for layer in getattr(action, "layers", []):
        for strip in layer.strips:
            for bag in getattr(strip, "channelbags", []):
                out.extend(bag.fcurves)
    return out


# ---------------------------------------------------------------- accessories
def _segment_distance(p, a, b):
    ab = b - a
    t = np.clip(((p - a) @ ab) / max(float(ab @ ab), 1e-12), 0.0, 1.0)
    return np.linalg.norm(p - (a + np.multiply.outer(t, ab)), axis=-1)


def _rig_of(target):
    if target.type == "ARMATURE":
        return target, None
    if target.type == "MESH":
        for mod in target.modifiers:
            if mod.type == "ARMATURE" and mod.object:
                return mod.object, target
    raise ToolError(f"{target.name} is neither a rig nor a rigged mesh (run rig_biped first)")


def attach_to(object, target, bone=None, mode="bone"):
    """Make an accessory follow a rig: rigid on one bone, or skinned with the body's weights."""
    ensure_object_mode()
    obj = get_object(object)
    rig, body = _rig_of(get_object(target))
    if obj in (rig, body):
        raise ToolError("Cannot attach an object to itself")
    lo, hi = world_bbox([obj])
    center = np.array(tuple((lo + hi) / 2))
    rw = rig.matrix_world
    deform = [b for b in rig.data.bones if b.use_deform]
    if bone:
        if bone not in rig.data.bones:
            raise ToolError(f"Rig {rig.name} has no bone {bone}; bones: {', '.join(b.name for b in deform)}")
        bone_name = bone
    else:
        dist = [_segment_distance(center, np.array(tuple(rw @ b.head_local)), np.array(tuple(rw @ b.tail_local)))
                for b in deform]
        bone_name = deform[int(np.argmin(dist))].name
    old_pose = rig.data.pose_position
    rig.data.pose_position = "REST"  # attach in rest pose, whatever frame the walk is on
    bpy.context.view_layer.update()
    try:
        keep = obj.matrix_world.copy()
        for mod in [m for m in getattr(obj, "modifiers", []) if m.type == "ARMATURE"]:
            obj.modifiers.remove(mod)
        weights_from = None
        if mode == "skin":
            if obj.type != "MESH":
                raise ToolError("mode skin needs a mesh; use mode bone for other objects")
            obj.vertex_groups.clear()
            if body is not None:
                weights_from = body.name
                _copy_weights(body, obj)
            else:
                group = obj.vertex_groups.new(name=bone_name)
                group.add(range(len(obj.data.vertices)), 1.0, "REPLACE")
            obj.parent = rig
            obj.parent_type = "OBJECT"
            obj.matrix_parent_inverse = rw.inverted()
            mod = obj.modifiers.new("Armature", "ARMATURE")
            mod.object = rig
        else:
            obj.parent = rig
            obj.parent_type = "BONE"
            obj.parent_bone = bone_name
            obj.matrix_parent_inverse = Matrix.Identity(4)
            bpy.context.view_layer.update()
            obj.matrix_world = keep
        bpy.context.view_layer.update()
        moved = (obj.matrix_world.translation - keep.translation).length
    finally:
        rig.data.pose_position = old_pose
        bpy.context.view_layer.update()
    return {"object": obj.name, "rig": rig.name, "bone": bone_name, "mode": mode, "weights_from": weights_from,
            "moved_m": round(moved, 5),
            "note": "Follows the rig in Blender, the viewer and glTF."}


def _copy_weights(body, obj):
    """Each accessory vertex takes the bone weights of the nearest body vertex (world space, rest pose)."""
    from mathutils.kdtree import KDTree

    bw, ow = body.matrix_world, obj.matrix_world
    verts = body.data.vertices
    tree = KDTree(len(verts))
    for i, v in enumerate(verts):
        tree.insert(bw @ v.co, i)
    tree.balance()
    names = {g.index: g.name for g in body.vertex_groups}
    groups = {}
    for v in obj.data.vertices:
        _, idx, _ = tree.find(ow @ v.co)
        for g in verts[idx].groups:
            if g.weight > 0.01 and g.group in names:
                name = names[g.group]
                if name not in groups:
                    groups[name] = obj.vertex_groups.new(name=name)
                groups[name].add([v.index], g.weight, "REPLACE")
