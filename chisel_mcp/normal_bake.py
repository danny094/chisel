# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""normal_bake: fine details of a detailed mesh (the original) as a normal map on a light mesh (e.g. part_retopo's).

The light mesh gets a UV layout ("Detail"), smooth shading and a material whose normal comes from the map, so it
looks like the original in Blender and in a glTF export. The bake runs in a SEPARATE headless Blender (like the
QuadriFlow step of part_retopo): stopped after `timeout` or when RAM runs low, the person's Blender never blocks.
The original is not changed (the bake works on copies)."""
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from .blender_ops import ToolError, ensure_object_mode, get_object, op_ctx
from .retopo import MIN_FREE_RAM, _free_ram


def _world_points(obj):
    me = obj.data
    P = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", P)
    P = P.reshape(-1, 3)
    M = np.array(obj.matrix_world)
    return P @ M[:3, :3].T + M[:3, 3]


def _distances(low, high, count=20000):
    """how far the source surface lies from the light mesh (world units): sets the ray reach of the bake.
    A light mesh that covers only part of the source (a net from one mask) has an open border: source points whose
    nearest spot is a face on that border lie beyond it and do not count (else the rest of the model sets the reach).
    For such a net only source points near it count at all (8 edge lengths, at least 1 cm): on a curved net (a roof)
    the parts below it lie straight under inner faces, not beyond the border, yet they are not its details."""
    edge_mm = low.get("chisel_net_edge_mm")
    cap = max(8 * float(edge_mm) / 1000, 0.01) if edge_mm else None
    PL = _world_points(low)
    polys = low.data.polygons
    bvh = BVHTree.FromPolygons([Vector(p) for p in PL], [tuple(p.vertices) for p in polys])
    count_e = {}
    for p in polys:
        for e in p.edge_keys:
            count_e[e] = count_e.get(e, 0) + 1
    open_e = {e for e, c in count_e.items() if c == 1}
    border = {p.index for p in polys if open_e and any(e in open_e for e in p.edge_keys)}
    PH = _world_points(high)
    rng = np.random.default_rng(0)
    pick = rng.choice(len(PH), size=min(count, len(PH)), replace=False)
    d = []
    for p in PH[pick]:
        hit = bvh.find_nearest(Vector(p)) if cap is None else bvh.find_nearest(Vector(p), cap)
        if hit[0] is not None and hit[2] not in border:
            d.append(hit[3])
    return np.array(d)


def prepare(low, high, size=2048, margin=16, extrusion=None, unwrap=True):
    """UV + smooth shading on the light mesh; copies of both written to a temp file for the bake process."""
    t0 = time.time()
    me = low.data
    if unwrap or not me.uv_layers.get("Detail"):
        old = me.uv_layers.get("Detail")
        if old:
            me.uv_layers.remove(old)
        uv = me.uv_layers.new(name="Detail")
        me.uv_layers.active = uv
        for o in bpy.context.view_layer.objects:
            o.select_set(False)
        low.select_set(True)
        bpy.context.view_layer.objects.active = low
        with op_ctx():
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_all(action="SELECT")
            bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.003)
            bpy.ops.object.mode_set(mode="OBJECT")
    me.uv_layers["Detail"].active_render = True
    me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), dtype=bool))
    me.update()
    d = _distances(low, high)
    reach = float(np.percentile(d, 99.5)) if len(d) else 0.01
    ext = float(extrusion) if extrusion else max(1.3 * reach, 0.0015)
    max_ray = 2.5 * ext
    work = Path(tempfile.mkdtemp(prefix="chisel_bake_"))
    lo = low.copy()
    lo.data = low.data.copy()
    hi = high.copy()
    hi.data = high.data.copy()
    hi.data.polygons.foreach_set("use_smooth", np.ones(len(hi.data.polygons), dtype=bool))
    for o in (lo, hi):
        for m in list(o.modifiers):
            o.modifiers.remove(m)
    lo["chisel_bake_role"], hi["chisel_bake_role"] = "low", "high"
    try:
        bpy.data.libraries.write(str(work / "in.blend"), {lo, hi}, compress=False)
    finally:
        for o in (lo, hi):
            data = o.data
            bpy.data.objects.remove(o)
            if data.users == 0:
                bpy.data.meshes.remove(data)
    return {"low": low.name, "high": high.name, "work": work, "size": int(size), "margin": int(margin),
            "extrusion": ext, "max_ray": max_ray, "reach_p995": reach, "prep_seconds": round(time.time() - t0, 1)}


def run_bake(state, timeout=600, cancel=None, progress=None):
    out = state["work"] / "normal.png"
    runner = Path(__file__).with_name("bake_runner.py")
    cmd = [bpy.app.binary_path, "-b", "--factory-startup", "--python", str(runner), "--", str(state["work"] / "in.blend"),
           str(out), str(state["size"]), repr(state["extrusion"]), repr(state["max_ray"]), str(state["margin"])]
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    t0 = time.time()
    free0 = _free_ram()
    low_ram = free0
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=flags)
    reason = None
    try:
        while proc.poll() is None:
            time.sleep(0.5)
            el = time.time() - t0
            free = _free_ram()
            if free is not None:
                low_ram = min(low_ram, free) if low_ram is not None else free
            if progress:
                progress(min(0.85, 0.15 + 0.7 * el / timeout), f"Backe Normal-Map ({int(el)} s)")
            if el > timeout:
                reason = f"The bake did not finish in {timeout} s and was stopped (nothing changed). Try a smaller size"
            elif cancel is not None and cancel():
                reason = "cancelled"
            elif free is not None and free < MIN_FREE_RAM:
                reason = "The bake was stopped: the PC is running out of RAM (nothing changed). Try a smaller size"
            if reason:
                proc.kill()
                proc.wait(10)
                break
    finally:
        if proc.poll() is None:
            proc.kill()
    log = (proc.stdout.read() or b"").decode("utf-8", "replace") if proc.stdout else ""
    if reason:
        raise ToolError(reason)
    if proc.returncode != 0 or not out.is_file():
        tail = " | ".join(line for line in log.splitlines()[-6:] if line.strip())
        raise ToolError(f"Bake failed (exit {proc.returncode}): {tail[:400]}")
    state["bake_seconds"] = round(time.time() - t0, 1)
    if free0 is not None and low_ram is not None:
        state["ram_peak_gb"] = round((free0 - low_ram) / 1e9, 2)  # how much the bake took at most
    return out


def finish(state, png, textures_dir, strength=1.0, hide_source=None):
    """normal map into the light mesh's material(s)"""
    low = bpy.data.objects.get(state["low"])
    if low is None:
        raise ToolError(f"Object '{state['low']}' is gone")
    high = bpy.data.objects.get(state["high"])
    textures_dir.mkdir(parents=True, exist_ok=True)
    target = textures_dir / f"{low.name}_normal_{time.strftime('%Y%m%d-%H%M%S')}.png"
    shutil.copyfile(png, target)
    image = bpy.data.images.load(str(target))
    image.colorspace_settings.name = "Non-Color"
    me = low.data
    for i, m in enumerate(me.materials):  # shared with the original (part_retopo copies the slots): own copy first,
        if m is not None and m.users > 1:  # the original must not get a normal map it has no UV layout for
            me.materials[i] = m.copy()
            me.materials[i].name = f"{low.name}_{m.name}"
    mats = [m for m in me.materials if m]
    if not mats:
        mat = bpy.data.materials.new(f"{low.name}_Detail")
        mat.use_nodes = True
        bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        src = next((m for m in (high.data.materials if high else []) if m and m.use_nodes), None)
        sb = next((n for n in src.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if src else None
        if sb is not None:
            bsdf.inputs["Base Color"].default_value = sb.inputs["Base Color"].default_value[:]
            bsdf.inputs["Roughness"].default_value = sb.inputs["Roughness"].default_value
        else:
            bsdf.inputs["Base Color"].default_value = (0.8, 0.8, 0.8, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.6
        me.materials.append(mat)
        mats = [mat]
    for mat in mats:
        mat.use_nodes = True
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        for n in [n for n in nodes if n.get("chisel_detail")]:  # an earlier normal_bake
            nodes.remove(n)
        bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            continue
        uvn = nodes.new("ShaderNodeUVMap")
        uvn.uv_map = "Detail"
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = image
        tex.interpolation = "Smart"
        nmap = nodes.new("ShaderNodeNormalMap")
        nmap.uv_map = "Detail"
        nmap.inputs["Strength"].default_value = float(strength)
        for n in (uvn, tex, nmap):
            n["chisel_detail"] = True
        uvn.location, tex.location, nmap.location = (bsdf.location.x - 900, bsdf.location.y - 400), \
            (bsdf.location.x - 650, bsdf.location.y - 400), (bsdf.location.x - 300, bsdf.location.y - 400)
        links.new(uvn.outputs["UV"], tex.inputs["Vector"])
        links.new(tex.outputs["Color"], nmap.inputs["Color"])
        links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    # glTF writes every UV map and the normal map refers to TEXCOORD_n: keep the layout the map uses first
    me.uv_layers.active = me.uv_layers["Detail"]
    me.uv_layers["Detail"].active_render = True
    me.update()
    out = {"object": low.name, "source": state["high"], "normal_map": str(target), "size": state["size"],
           "uv": "Detail", "ray_reach_m": round(state["extrusion"], 4),
           "seconds": {"prepare": state["prep_seconds"], "bake": state.get("bake_seconds")},
           "hint": "Check one close render with style final: Workbench (studio) does not show normal maps."}
    if "ram_peak_gb" in state:
        out["ram_peak_gb"] = state["ram_peak_gb"]
    if hide_source is None:  # a net from masks covers only part of the source: hiding it would hide the rest
        hide_source = "chisel_from_mask" not in low.keys()
    if hide_source and high is not None:  # both lie on top of each other: show only the light mesh
        high.hide_set(True)
        high.hide_render = True
        out["source_hidden"] = high.name
        out["hint"] += f" The source '{high.name}' is hidden (object_visibility shows it again)."
    return out


def cleanup(state):
    if state and state.get("work"):
        shutil.rmtree(state["work"], ignore_errors=True)


def resolve(object, source=None):
    ensure_object_mode()
    low = get_object(object, mesh=True)
    name = source or low.get("chisel_retopo_source")
    if not name:
        raise ToolError("Give `source`: the detailed object to take the details from (part_retopo and mask_densify "
                        "results know it)")
    high = get_object(name, mesh=True)
    if high is low:
        raise ToolError("source and object must be different objects")
    return low, high


def normal_bake(project, object, source=None, size=2048, margin=16, extrusion=None, strength=1.0, timeout=600,
                hide_source=None):
    """All steps in one go (headless tests; the tool runs them as a job)."""
    low, high = resolve(object, source)
    state = prepare(low, high, size, margin, extrusion)
    try:
        png = run_bake(state, timeout)
        return finish(state, png, Path(project.root) / "textures" if project else state["work"].parent / "chisel_textures",
                      strength, hide_source)
    finally:
        cleanup(state)
