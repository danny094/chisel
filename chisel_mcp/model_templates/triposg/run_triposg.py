# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""TripoSG image -> detailed shape runner for Chisel (geometry only, MIT).

  python run_triposg.py --code TRIPOSG_REPO --weights WEIGHTS_DIR --image in.png --out OUT_DIR
                        [--steps 50] [--guidance 7] [--seed 42] [--octree 9]
                        [--birefnet birefnet.safetensors --comfy-dir COMFYUI_DIR]

- Background removal with BiRefNet (MIT) instead of TripoSG's default RMBG-1.4 (non-commercial license).
- Uses the hierarchical scikit-image extraction, so the CUDA extension `diso` is not needed.
- Loads weights directly in float16 to keep system RAM low.
"""

import argparse
import os
import sys
import time
import types

parser = argparse.ArgumentParser()
parser.add_argument("--code", required=True)
parser.add_argument("--weights", required=True)
parser.add_argument("--image", required=True)
parser.add_argument("--out", required=True)
parser.add_argument("--steps", type=int, default=50)
parser.add_argument("--guidance", type=float, default=7.0)
parser.add_argument("--seed", type=int, default=42)
parser.add_argument("--octree", type=int, default=9, help="extraction depth: 8 coarse/fast, 9 default, 10 fine/slow")
parser.add_argument("--birefnet", default=None)
parser.add_argument("--comfy-dir", default=None)
parser.add_argument("--padding", type=float, default=0.1)
args = parser.parse_args()
t0 = time.time()


def step(text):
    print(f"[{time.time() - t0:6.1f}s] {text}", flush=True)


# `diso` is only needed for the flash decoder we do not use
sys.modules.setdefault("diso", types.SimpleNamespace(DiffDMC=None))
sys.path.insert(0, args.code)
sys.path.insert(0, os.path.join(args.code, "scripts"))

step("Lade Bibliotheken")
import numpy as np  # noqa: E402
import torch  # noqa: E402
import trimesh  # noqa: E402
from PIL import Image  # noqa: E402
from skimage import measure  # noqa: E402

from triposg.pipelines.pipeline_triposg import TripoSGPipeline  # noqa: E402


def birefnet_alpha(img):
    sys.path.insert(0, args.comfy_dir)
    import comfy.bg_removal_model as bgm

    model = bgm.load(args.birefnet)
    pixels = torch.from_numpy(np.array(img.convert("RGB")).astype(np.float32) / 255.0)[None]
    with torch.no_grad():
        mask = model.encode_image(pixels)[0].float().cpu().numpy()
    del model
    torch.cuda.empty_cache()
    return np.clip((mask - 0.3) / 0.4, 0.0, 1.0)


def prepare(path):
    img = Image.open(path)
    rgba = np.array(img.convert("RGBA")).astype(np.float32) / 255.0
    if rgba[..., 3].min() > 0.99:
        if not (args.birefnet and args.comfy_dir):
            sys.exit("Picture without transparency and no BiRefNet: please use a cut-out PNG.")
        step("Cutting out with BiRefNet")
        rgba[..., 3] = birefnet_alpha(img)
    alpha = rgba[..., 3]
    lab = measure.label(alpha > 0.5)
    if lab.max() > 1:  # keep the main object
        sizes = np.bincount(lab.ravel())
        sizes[0] = 0
        keep = lab == sizes.argmax()
        alpha = np.where(keep, alpha, 0.0)
    ys, xs = np.nonzero(alpha > 0.5)
    if not len(ys):
        sys.exit("No object found in the picture.")
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    size = int(max(y1 - y0, x1 - x0) * (1 + 2 * args.padding))
    canvas = np.ones((size, size, 3), dtype=np.float32)  # white background like TripoSG's own prep
    oy, ox = (size - (y1 - y0)) // 2, (size - (x1 - x0)) // 2
    a = alpha[y0:y1, x0:x1, None]
    canvas[oy:oy + (y1 - y0), ox:ox + (x1 - x0)] = rgba[y0:y1, x0:x1, :3] * a + (1 - a)
    out = Image.fromarray((canvas * 255).astype(np.uint8))
    out.save(os.path.join(args.out, "input_prepared.png"))
    return out


os.makedirs(args.out, exist_ok=True)
step("Preparing the picture")
image = prepare(args.image)

step("Lade TripoSG (float16)")
pipe = TripoSGPipeline.from_pretrained(args.weights, torch_dtype=torch.float16).to("cuda", torch.float16)
step(f"Diffusion: {args.steps} Schritte")


def progress(pipeline, i, t, kwargs):
    if i % 5 == 0 or i == args.steps - 1:
        step(f"Schritt {i + 1}/{args.steps}")
    return kwargs


with torch.no_grad():
    result = pipe(image=image, num_inference_steps=args.steps, guidance_scale=args.guidance,
                  generator=torch.Generator(device="cuda").manual_seed(args.seed),
                  use_flash_decoder=False, hierarchical_octree_depth=args.octree,
                  callback_on_step_end=progress).samples[0]
step("Erzeuge Mesh")
mesh = trimesh.Trimesh(result[0].astype(np.float32), np.ascontiguousarray(result[1]))
mesh.export(os.path.join(args.out, "model.glb"))
step(f"Fertig: {len(mesh.vertices)} Vertices, {len(mesh.faces)} Dreiecke, "
     f"VRAM-Spitze {torch.cuda.max_memory_allocated() / 1024 ** 3:.1f} GB")
