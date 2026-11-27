# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""TripoSR image -> mesh runner for Chisel (no ComfyUI server needed).

Runs with any Python that has torch, transformers, omegaconf, einops, trimesh, scikit-image and the
TripoSR `tsr` package (here: the copy from ComfyUI-Flowty-TripoSR, which uses scikit-image marching cubes).

  python run_triposr.py --code DIR_WITH_tsr --weights model.ckpt --config config.yaml
                        --image in.png --out OUT_DIR [--resolution 256] [--bg-tolerance 0.12]
"""

import argparse
import os
import sys
import time

parser = argparse.ArgumentParser()
parser.add_argument("--code", required=True, help="folder that contains the tsr package")
parser.add_argument("--weights", required=True)
parser.add_argument("--config", required=True)
parser.add_argument("--image", required=True)
parser.add_argument("--out", required=True)
parser.add_argument("--resolution", type=int, default=256)
parser.add_argument("--threshold", type=float, default=25.0)
parser.add_argument("--foreground-ratio", type=float, default=0.85)
parser.add_argument("--bg-tolerance", type=float, default=0.12)
parser.add_argument("--chunk-size", type=int, default=8192)
parser.add_argument("--birefnet", default=None, help="BiRefNet weights for clean cutouts (optional)")
parser.add_argument("--comfy-dir", default=None, help="ComfyUI folder providing the BiRefNet code (library only)")
parser.add_argument("--no-colors", action="store_true", help="shape only (texture later)")
args = parser.parse_args()

t0 = time.time()


def step(text):
    print(f"[{time.time() - t0:5.1f}s] {text}", flush=True)


sys.path.insert(0, args.code)
step("Lade Bibliotheken")
import numpy as np  # noqa: E402
import torch  # noqa: E402
from PIL import Image  # noqa: E402
from skimage import measure, morphology  # noqa: E402
from tsr.system import TSR  # noqa: E402
from tsr.utils import resize_foreground, to_gradio_3d_orientation  # noqa: E402


def birefnet_alpha(img):
    """Segment the main object with BiRefNet (ComfyUI's model code, imported as a library)."""
    sys.path.insert(0, args.comfy_dir)
    import comfy.bg_removal_model as bgm

    model = bgm.load(args.birefnet)
    if model is None:
        raise RuntimeError("BiRefNet weights not recognized")
    pixels = torch.from_numpy(np.array(img.convert("RGB")).astype(np.float32) / 255.0)[None]
    with torch.no_grad():
        mask = model.encode_image(pixels)[0].float().cpu().numpy()
    del model
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    return np.clip((mask - 0.3) / 0.4, 0.0, 1.0)  # soft edge, shadows and haze drop out


def cut_out(img, tolerance):
    """Alpha from the image, BiRefNet when available, else a flood-from-border cutout."""
    rgba = np.array(img.convert("RGBA")).astype(np.float32) / 255.0
    if rgba[..., 3].min() < 0.99:
        return rgba
    if args.birefnet and args.comfy_dir:
        try:
            step("Cutting out with BiRefNet")
            rgba[..., 3] = birefnet_alpha(img)
            return rgba
        except Exception as error:  # fall back to the simple cutout
            step(f"BiRefNet not usable ({error}), simple cut-out")
    rgb = rgba[..., :3]
    border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
    bg = np.median(border, axis=0)
    close = np.linalg.norm(rgb - bg, axis=-1) < tolerance
    labels = measure.label(close, connectivity=1)
    edge = set(np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))) - {0}
    background = np.isin(labels, list(edge))
    fg = ~background
    fg = morphology.binary_opening(fg, morphology.disk(2))
    keep = measure.label(fg)
    if keep.max() > 1:  # keep only the biggest object (drops stray specks)
        sizes = np.bincount(keep.ravel())
        sizes[0] = 0
        fg = keep == sizes.argmax()
    rgba[..., 3] = fg.astype(np.float32)
    return rgba


step("Preparing the picture")
rgba = cut_out(Image.open(args.image), args.bg_tolerance)
if rgba[..., 3].sum() < 100:
    sys.exit("No object found in the picture (background cannot be separated). Use a picture with a plain background.")
image = resize_foreground(Image.fromarray((rgba * 255).astype(np.uint8)), args.foreground_ratio)
arr = np.array(image).astype(np.float32) / 255.0
arr = arr[..., :3] * arr[..., 3:4] + (1 - arr[..., 3:4]) * 0.5
image = Image.fromarray((arr * 255.0).astype(np.uint8))
os.makedirs(args.out, exist_ok=True)
image.save(os.path.join(args.out, "input_prepared.png"))

device = "cuda" if torch.cuda.is_available() else "cpu"
step(f"Loading model ({device})")
model = TSR.from_pretrained_custom(args.weights, args.config)
model.renderer.set_chunk_size(args.chunk_size)
model.to(device)

step("Computing the shape")
with torch.no_grad():
    scene_codes = model([image], device=device)
step(f"Making the mesh (resolution {args.resolution})")
mesh = model.extract_mesh(scene_codes, resolution=args.resolution, threshold=args.threshold)[0]
mesh = to_gradio_3d_orientation(mesh)  # Y-up like glTF
# TripoSR predicts display (sRGB) colors; glTF COLOR_0 is linear. Without this the model looks washed out.
colors = np.asarray(mesh.visual.vertex_colors, dtype=np.float32) / 255.0
rgb = colors[:, :3]
rgb = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
colors[:, :3] = rgb
mesh.visual.vertex_colors = np.clip(colors * 255.0 + 0.5, 0, 255).astype(np.uint8)
if args.no_colors:
    import trimesh
    mesh = trimesh.Trimesh(mesh.vertices, mesh.faces, process=False)
target = os.path.join(args.out, "model.glb")
mesh.export(target)
step(f"Fertig: {len(mesh.vertices)} Vertices, {len(mesh.faces)} Dreiecke")
