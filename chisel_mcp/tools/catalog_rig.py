# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: Rigging and animation."""

from .base import Tool, _anim


def tools(app, project, summary):
    return [
        Tool(
            "rig_biped", "Rig character",
            "Add a humanoid skeleton fitted to a character mesh (T-pose or A-pose, standing on the ground, facing "
            "-Y) and bind it with automatic weights (envelope fallback). Returns the rig name for animate_walk.",
            {"properties": {"object": {"type": "string"}, "name": {"type": "string"}, "group": {"type": "string"},
                            "facing": {"type": "string", "enum": ["-Y", "+Y"], "default": "-Y",
                                       "description": "which way the character looks; generated models are "
                                                      "already turned to -Y"}},
             "required": ["object"]},
            lambda a: _anim().rig_biped(**a), write=True,
            checkpoint_label=lambda a: f"{a['object']} rigged",
        ),
        Tool(
            "attach_to", "Attach accessory",
            "Make a separate part (helmet gear, radio, backpack, weapon) follow a rigged character in Blender, the "
            "viewer and glTF. target: the rig or the rigged body mesh. mode bone: rigid on one bone (nearest bone "
            "unless `bone` is given; for hard parts). mode skin: copies the body's weights from the nearest skin "
            "(for straps, pouches, cloth that should bend). Keeps the part where it is.",
            {"properties": {
                "object": {"type": "string"}, "target": {"type": "string"},
                "bone": {"type": "string", "description": "e.g. head, chest, hand.R; default nearest"},
                "mode": {"type": "string", "enum": ["bone", "skin"], "default": "bone"},
            }, "required": ["object", "target"]},
            lambda a: _anim().attach_to(**a), write=True,
            checkpoint_label=lambda a: f"{a['object']} attached to {a['target']}",
        ),
        Tool(
            "animate_walk", "Walk cycle",
            "Create a looping in-place walk cycle on a rig from rig_biped (legs, knees, feet, arm swing, hip bounce, "
            "slight lean). Lowers T-pose arms automatically. The viewer plays it under Animation.",
            {"properties": {
                "rig": {"type": "string"}, "name": {"type": "string", "default": "Walk"},
                "frames": {"type": "integer", "minimum": 8, "maximum": 96, "default": 24},
                "leg_swing_deg": {"type": "number", "minimum": 5, "maximum": 50, "default": 28},
                "knee_deg": {"type": "number", "minimum": 0, "maximum": 90, "default": 45},
                "arm_swing_deg": {"type": "number", "minimum": 0, "maximum": 60, "default": 22},
                "arms_down_deg": {"type": "number", "minimum": 0, "maximum": 90, "default": 72},
                "bounce": {"type": "number", "minimum": 0, "maximum": 0.2, "default": 0.025},
                "lean_deg": {"type": "number", "minimum": -20, "maximum": 20, "default": 4},
                "root_motion": {"type": "boolean", "default": False,
                                "description": "true = walks forward with feet planted; false = in place (game loop)"},
            }, "required": ["rig"]},
            lambda a: _anim().animate_walk(**a), write=True,
            checkpoint_label=lambda a: f"Walk cycle {a.get('name', 'Walk')}",
        ),
    ]
