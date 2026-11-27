# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Demo generator: writes an OBJ totem (one block per prompt word). Shows the backend contract:
read arguments, print progress lines, write one model file into --out, exit 0."""

import argparse
import random
import time
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--prompt", default="")
parser.add_argument("--out", required=True)
parser.add_argument("--seed", type=int, default=0)
args = parser.parse_args()

rng = random.Random(args.seed or len(args.prompt))
words = [w for w in args.prompt.split() if w][:8] or ["block"]
verts, faces, z = [], [], 0.0
for i, word in enumerate(words):
    print(f"block {i + 1}/{len(words)}: {word}", flush=True)
    time.sleep(0.1)
    w = 0.4 + rng.random() * 0.6
    h = 0.2 + min(len(word), 10) * 0.05
    base = len(verts)
    for dz in (0.0, h):
        for x, y in ((-w, -w), (w, -w), (w, w), (-w, w)):
            verts.append((x / 2, y / 2, z + dz))
    quads = [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
    faces += [tuple(base + q + 1 for q in quad) for quad in quads]
    z += h

out = Path(args.out)
out.mkdir(parents=True, exist_ok=True)
# OBJ and glTF are Y-up by convention: (x, y, z) Z-up -> (x, z, -y)
lines = [f"v {x:.4f} {z:.4f} {-y:.4f}" for x, y, z in verts] + ["f " + " ".join(map(str, f)) for f in faces]
(out / "model.obj").write_text("\n".join(lines) + "\n", encoding="utf-8")
print("done", flush=True)
