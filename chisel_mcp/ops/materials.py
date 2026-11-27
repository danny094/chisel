# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""material_set and colour helpers."""

import bpy

from .base import ToolError, get_object

def _srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def parse_color(value):
    """'#RRGGBB' (sRGB, like a color picker) or [r, g, b] (linear 0..1) -> linear [r, g, b]."""
    if isinstance(value, str):
        text = value.strip().lstrip("#")
        if len(text) == 3:
            text = "".join(ch * 2 for ch in text)
        if len(text) != 6 or any(ch not in "0123456789abcdefABCDEF" for ch in text):
            raise ToolError(f"Color '{value}' must be '#RRGGBB' or [r, g, b]")
        return [round(_srgb_to_linear(int(text[i:i + 2], 16) / 255.0), 5) for i in (0, 2, 4)]
    values = list(value)[:3]
    if len(values) != 3:
        raise ToolError("Color lists need three values [r, g, b] in 0..1 (linear)")
    return [float(v) for v in values]


def material_set(object, base_color=None, roughness=None, metallic=None, emission_color=None,
                 emission_strength=None, name=None):
    obj = get_object(object, mesh=True)
    mat = obj.active_material
    if mat is None or (name and mat.name != name):
        mat = bpy.data.materials.get(name) if name else None
        mat = mat or bpy.data.materials.new(name or f"{obj.name}_mat")
        if obj.material_slots:
            obj.material_slots[obj.active_material_index].material = mat
        else:
            obj.data.materials.append(mat)
    if mat.node_tree is None:
        try:
            mat.use_nodes = True
        except (AttributeError, TypeError):
            pass
    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if mat.node_tree else None

    def set_input(label, value):
        if bsdf is not None and label in bsdf.inputs:
            bsdf.inputs[label].default_value = value

    if base_color is not None:
        rgba = parse_color(base_color) + [1.0]
        mat.diffuse_color = rgba
        set_input("Base Color", rgba)
    if roughness is not None:
        mat.roughness = roughness
        set_input("Roughness", roughness)
    if metallic is not None:
        mat.metallic = metallic
        set_input("Metallic", metallic)
    if emission_color is not None:
        set_input("Emission Color", parse_color(emission_color) + [1.0])
    if emission_strength is not None:
        set_input("Emission Strength", emission_strength)
    return {"object": obj.name, "material": mat.name}
