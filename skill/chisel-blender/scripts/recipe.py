# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Generate ready `build` requests for common blockouts.

  recipe.py house --name Haus --width 2 --depth 1.6 --height 1.4 --style comic
  recipe.py tree  --name Baum --height 2.5 --kind round|pine --at 3 0 0
  recipe.py rock  --name Fels --size 0.8 --seed 3
  recipe.py table --name Tisch --width 1.2 --depth 0.7 --height 0.75
  recipe.py chair --name Stuhl
  recipe.py fence --name Zaun --length 4 --posts 6

Prints the JSON for the `build` tool. Add --send to run it on the server right away
(uses chisel.py settings: --url / CHISEL_URL). Sizes in meters, front faces -Y, ground at z=0.
"""

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from palette import PALETTES  # noqa: E402


def mat(name, color, **extra):
    return {"name": name, "base_color": color, **extra}


def add(name, kind, at, **args):
    return {"tool": "object_add", "args": {"kind": kind, "name": name, "location": list(at), **args}}


def offset(at, dx=0.0, dy=0.0, dz=0.0):
    return [at[0] + dx, at[1] + dy, at[2] + dz]


def house(a, pal):
    w, d, h = a.width, a.depth, a.height
    roof_h = a.roof or h * 0.68
    p = a.name
    bevel = [{"op": "bevel", "width": min(w, d) * 0.03, "segments": 3}]
    steps = [
        add(f"{p}_Walls", "cube", offset(a.at, dz=h / 2), dimensions=[w, d, h],
            modifiers=bevel + [{"op": "shade_smooth"}], material=mat(f"{p}_Wall", pal["wall"], roughness=0.9)),
        add(f"{p}_Roof", "prism", offset(a.at, dz=h + roof_h / 2 - 0.02), dimensions=[w * 1.2, d * 1.22, roof_h],
            modifiers=[{"op": "bevel", "width": min(w, d) * 0.02, "segments": 2}],
            material=mat(f"{p}_Roof", pal["roof"], roughness=0.7)),
        add(f"{p}_Door", "cube", offset(a.at, dx=w * 0.2, dy=-d / 2, dz=h * 0.27), dimensions=[w * 0.22, 0.1, h * 0.54],
            modifiers=[{"op": "bevel", "width": 0.02, "segments": 2}], material=mat(f"{p}_Door", pal["wood"])),
        add(f"{p}_Knob", "uv_sphere", offset(a.at, dx=w * 0.27, dy=-d / 2 - 0.06, dz=h * 0.27), size=0.08,
            detail="low", material=mat(f"{p}_Gold", pal["metal_gold"], metallic=0.8, roughness=0.3)),
        add(f"{p}_Window_F", "cube", offset(a.at, dx=-w * 0.22, dy=-d / 2, dz=h * 0.6), dimensions=[w * 0.22, 0.1, h * 0.32],
            material=mat(f"{p}_Window", pal["window_glow"], emission_color=pal["window_glow"], emission_strength=1.5)),
        add(f"{p}_Window_S", "cube", offset(a.at, dx=w / 2, dz=h * 0.6), dimensions=[0.1, d * 0.28, h * 0.32],
            material={"name": f"{p}_Window"}),
    ]
    if a.chimney:
        steps.append(add(f"{p}_Chimney", "cube", offset(a.at, dx=-w * 0.3, dy=d * 0.22, dz=h + roof_h * 0.75),
                         dimensions=[w * 0.14, w * 0.14, roof_h * 0.8], rotation_deg=[0, 6, 0],
                         material=mat(f"{p}_Brick", pal["brick"])))
    if a.ground:
        steps.append(add(f"{p}_Ground", "cylinder", offset(a.at, dz=-0.05), dimensions=[w * 2.4, d * 2.5, 0.1],
                         material=mat(f"{p}_Grass", pal["grass"], roughness=1.0)))
    return steps


def tree(a, pal):
    h, p = a.height, a.name
    trunk_h = h * 0.45
    steps = [add(f"{p}_Trunk", "cylinder", offset(a.at, dz=trunk_h / 2), dimensions=[h * 0.1, h * 0.1, trunk_h],
                 material=mat(f"{p}_Bark", pal["trunk"]))]
    if a.kind == "pine":
        for i, s in enumerate((0.75, 0.58, 0.4)):
            steps.append(add(f"{p}_Crown{i + 1}", "cone", offset(a.at, dz=trunk_h * 0.7 + i * h * 0.2 + h * 0.15),
                             dimensions=[h * s, h * s, h * 0.38], material=mat(f"{p}_Needles", pal["leaves"])))
    else:
        steps.append(add(f"{p}_Crown", "ico_sphere", offset(a.at, dz=trunk_h + h * 0.25), dimensions=[h * 0.62] * 2 + [h * 0.55],
                         detail="medium", material=mat(f"{p}_Leaves", pal["leaves"], roughness=0.9)))
        steps.append({"tool": "sculpt_region", "args": {"object": f"{p}_Crown", "operation": "noise",
                                                        "center": offset(a.at, dz=trunk_h + h * 0.25),
                                                        "radius": h * 0.5, "strength": 0.12, "scale": 2.5,
                                                        "seed": a.seed}})
    return steps


def rock(a, pal):
    s, p = a.size, a.name
    center = offset(a.at, dz=s * 0.35)
    return [
        add(p, "ico_sphere", center, dimensions=[s, s * 0.85, s * 0.7], detail="high",
            material=mat(f"{p}_Stone", pal["stone"], roughness=1.0)),
        {"tool": "sculpt_region", "args": {"object": p, "operation": "noise", "center": center, "radius": s,
                                           "strength": 0.25, "scale": 1.8, "seed": a.seed}},
        {"tool": "sculpt_region", "args": {"object": p, "operation": "flatten", "center": offset(a.at, dz=0.0),
                                           "radius": s * 0.6, "strength": 0.8}},
    ]


def table(a, pal):
    w, d, h, p = a.width, a.depth, a.height, a.name
    top = 0.05
    wood = mat(f"{p}_Wood", pal["wood"], roughness=0.7)
    steps = [add(f"{p}_Top", "cube", offset(a.at, dz=h - top / 2), dimensions=[w, d, top],
                 modifiers=[{"op": "bevel", "width": 0.01, "segments": 2}], material=wood)]
    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        steps.append(add(f"{p}_Leg{i + 1}", "cube", offset(a.at, sx * (w / 2 - 0.06), sy * (d / 2 - 0.06), (h - top) / 2),
                         dimensions=[0.06, 0.06, h - top], material={"name": f"{p}_Wood"}))
    return steps


def chair(a, pal):
    p, seat = a.name, 0.45
    steps = table(argparse.Namespace(name=p, width=0.45, depth=0.45, height=seat, at=a.at), pal)
    steps.append(add(f"{p}_Back", "cube", offset(a.at, dy=0.2, dz=seat + 0.25), dimensions=[0.45, 0.04, 0.5],
                     modifiers=[{"op": "bevel", "width": 0.01, "segments": 2}], material={"name": f"{p}_Wood"}))
    return steps


def fence(a, pal):
    p, n, length = a.name, max(2, a.posts), a.length
    wood = mat(f"{p}_Wood", pal["wood"], roughness=0.9)
    steps = []
    for i in range(n):
        x = -length / 2 + i * length / (n - 1)
        steps.append(add(f"{p}_Post{i + 1}", "cube", offset(a.at, dx=x, dz=0.45), dimensions=[0.08, 0.08, 0.9],
                         material=wood if i == 0 else {"name": f"{p}_Wood"}))
    for j, z in enumerate((0.35, 0.7)):
        steps.append(add(f"{p}_Rail{j + 1}", "cube", offset(a.at, dz=z), dimensions=[length + 0.1, 0.04, 0.08],
                         material={"name": f"{p}_Wood"}))
    return steps


RECIPES = {"house": house, "tree": tree, "rock": rock, "table": table, "chair": chair, "fence": fence}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("recipe", choices=sorted(RECIPES))
    parser.add_argument("--name")
    parser.add_argument("--at", nargs=3, type=float, default=[0.0, 0.0, 0.0])
    parser.add_argument("--style", default="comic", choices=sorted(PALETTES))
    parser.add_argument("--width", type=float, default=2.0)
    parser.add_argument("--depth", type=float, default=1.6)
    parser.add_argument("--height", type=float, default=None)
    parser.add_argument("--roof", type=float, default=None)
    parser.add_argument("--size", type=float, default=0.8)
    parser.add_argument("--length", type=float, default=4.0)
    parser.add_argument("--posts", type=int, default=6)
    parser.add_argument("--kind", default="round", choices=["round", "pine"])
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--no-chimney", dest="chimney", action="store_false")
    parser.add_argument("--no-ground", dest="ground", action="store_false")
    parser.add_argument("--send", action="store_true", help="run on the Chisel server via chisel.py")
    args, passthrough = parser.parse_known_args()
    defaults = {"house": 1.4, "tree": 2.5, "table": 0.75}
    args.height = args.height or defaults.get(args.recipe, 1.0)
    if args.recipe == "table" and args.width == 2.0:
        args.width, args.depth = 1.2, 0.7
    args.name = args.name or args.recipe.title()
    pal = {**PALETTES["comic"], **PALETTES[args.style]}
    request = {"label": f"{args.name} ({args.recipe}, {args.style})", "steps": RECIPES[args.recipe](args, pal)}
    text = json.dumps(request, ensure_ascii=False)
    if not args.send:
        print(text)
        return 0
    tmp = Path(os.environ.get("TEMP", "/tmp")) / f"chisel_recipe_{os.getpid()}.json"
    tmp.write_text(text, encoding="utf-8")
    try:
        return subprocess.call([sys.executable, str(Path(__file__).parent / "chisel.py"), "call", "build",
                                "@" + str(tmp), "--wait", *passthrough])
    finally:
        tmp.unlink(missing_ok=True)


if __name__ == "__main__":
    sys.exit(main())
