# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""TRELLIS (microsoft/TRELLIS-image-large, MIT) image -> coloured mesh runner for Chisel.

  python run_trellis.py --code TRELLIS_REPO --weights WEIGHTS_DIR --image in.png [more views ...] [--sheet] --out OUT_DIR
                        [--seed 42] [--ss-steps 12] [--slat-steps 12]
                        [--birefnet birefnet.safetensors --comfy-dir COMFYUI_DIR --cutout-python COMFY_PYTHON]

Made to fit an 8 GB card and a lean install:
- Only the mesh decoder is used (vertex colours). No Gaussian/radiance decoders, so the restricted-licence
  rasterizers (nvdiffrast, diff-gaussian-rasterization) and kaolin are not needed; texture comes later from
  Chisel's texture_project.
- Each network sits in system RAM and moves to the GPU only while it runs (one at a time).
- Background removal with BiRefNet (MIT) instead of rembg/u2net, run in ComfyUI's own Python (its code needs a
  newer torch than TRELLIS); xformers attention (Turing has no flash-attn).
"""

import argparse
import os
import sys
import time
import types

parser = argparse.ArgumentParser()
parser.add_argument("--code", required=True)
parser.add_argument("--weights", required=True)
parser.add_argument("--image", required=True, nargs="+",
                    help="one picture, or several views of the same object (front first)")
parser.add_argument("--sheet", action="store_true",
                    help="the picture is a sheet with several views side by side: split it into the views")
parser.add_argument("--multi-mode", choices=["stochastic", "multidiffusion"], default="stochastic",
                    help="several views: switch between them per step (fast) or average them (slower)")
parser.add_argument("--out", required=True)
parser.add_argument("--seed", type=int, default=42)
parser.add_argument("--ss-steps", type=int, default=12)
parser.add_argument("--slat-steps", type=int, default=12)
parser.add_argument("--birefnet", default=None)
parser.add_argument("--comfy-dir", default=None)
parser.add_argument("--cutout-python", default=None, help="Python of the ComfyUI install that runs BiRefNet")
parser.add_argument("--decode-only", default=None, help=argparse.SUPPRESS)  # internal: retry of the mesh step
args = parser.parse_args()
t0 = time.time()


def step(text):
    torch_mod = sys.modules.get("torch")
    vram = ""
    if torch_mod is not None and torch_mod.cuda.is_initialized():
        vram = f" · VRAM {torch_mod.cuda.memory_reserved() / 1024 ** 3:.1f} GB"
    print(f"[{time.time() - t0:6.1f}s] {text}{vram}", flush=True)


# grow memory blocks instead of caching many fixed ones: without this PyTorch reserved 12.7 GB for an 8.2 GB peak
# in the mesh step, and on an 8 GB card the rest spilled into Windows RAM (measured 26.11.2026)
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")
os.environ.setdefault("ATTN_BACKEND", "xformers")
os.environ.setdefault("SPCONV_ALGO", "native")
# modules TRELLIS imports but this mesh-only path never calls
sys.modules.setdefault("rembg", types.SimpleNamespace(new_session=None, remove=None))
_kaolin = types.ModuleType("kaolin")
_kaolin.utils = types.ModuleType("kaolin.utils")
_kaolin.utils.testing = types.SimpleNamespace(check_tensor=lambda *a, **k: True)
sys.modules.setdefault("kaolin", _kaolin)
sys.modules.setdefault("kaolin.utils", _kaolin.utils)
sys.modules.setdefault("kaolin.utils.testing", _kaolin.utils.testing)
# the text-to-3D pipeline (CLIP via transformers, open3d) is imported by the package but not used here
sys.modules.setdefault("trellis.pipelines.trellis_text_to_3d", types.SimpleNamespace(TrellisTextTo3DPipeline=None))
sys.path.insert(0, args.code)

step("Lade Bibliotheken")
import numpy as np  # noqa: E402
import torch  # noqa: E402
import trimesh  # noqa: E402
from PIL import Image  # noqa: E402

from trellis.pipelines import TrellisImageTo3DPipeline  # noqa: E402


CUTOUT = """
import sys, numpy as np, torch
from PIL import Image
sys.path.insert(0, sys.argv[1])
import comfy.bg_removal_model as bgm
model = bgm.load(sys.argv[2])
px = torch.from_numpy(np.array(Image.open(sys.argv[3]).convert("RGB")).astype(np.float32) / 255.0)[None]
with torch.no_grad():
    mask = model.encode_image(px)[0].float().cpu().numpy()
np.save(sys.argv[4], mask)
"""


def birefnet_alpha(path):  # a separate process: ComfyUI's code needs its own (newer) torch
    import subprocess

    npy = os.path.join(args.out, "mask.npy")
    res = subprocess.run([args.cutout_python, "-c", CUTOUT, args.comfy_dir, args.birefnet, path, npy],
                         capture_output=True, text=True)
    if res.returncode != 0:
        sys.exit("Freistellen fehlgeschlagen: " + res.stderr[-400:])
    mask = np.load(npy)
    os.remove(npy)
    return np.clip((mask - 0.3) / 0.4, 0.0, 1.0)


def cut_out(path):
    rgba = np.array(Image.open(path).convert("RGBA")).astype(np.float32) / 255.0
    if rgba[..., 3].min() > 0.99:
        if not (args.birefnet and args.comfy_dir and args.cutout_python):
            sys.exit("Picture without transparency and no BiRefNet: please use a cut-out PNG.")
        step("Cutting out with BiRefNet")
        rgba[..., 3] = birefnet_alpha(path)
    if not (rgba[..., 3] > 0.8).any():
        sys.exit("No object found in the picture.")
    return rgba


def split_sheet(rgba):
    """Views side by side on one sheet: every large separate shape is one view (left to right). Small shapes
    (lettering, logos, props lying apart) are dropped: anything under a fifth of the largest view's area."""
    from scipy import ndimage

    solid = ndimage.binary_closing(rgba[..., 3] > 0.5, iterations=3)
    labels, count = ndimage.label(solid)
    if count == 0:
        sys.exit("No object found in the sheet.")
    areas = ndimage.sum(solid, labels, range(1, count + 1))
    keep = [i + 1 for i, a in enumerate(areas) if a >= 0.2 * areas.max()]
    boxes = ndimage.find_objects(labels)
    views = []
    for lab in sorted(keep, key=lambda l: boxes[l - 1][1].start):
        ys, xs = boxes[lab - 1]
        pad = 8
        y0, y1 = max(0, ys.start - pad), min(rgba.shape[0], ys.stop + pad)
        x0, x1 = max(0, xs.start - pad), min(rgba.shape[1], xs.stop + pad)
        view = rgba[y0:y1, x0:x1].copy()
        view[..., 3] *= ndimage.binary_dilation(labels[y0:y1, x0:x1] == lab, iterations=2)  # only this shape
        views.append(view)
    return views


def prepare(paths):
    """The views as cut-out RGBA pictures; the first one (the front) is also saved as input_prepared.png, which
    Chisel uses to turn the result's front to -Y."""
    if args.sheet:
        views = split_sheet(cut_out(paths[0]))
        step(f"Blatt in {len(views)} Ansichten zerlegt")
    else:
        views = [cut_out(p) for p in paths]
    images = [Image.fromarray((v * 255).astype(np.uint8), "RGBA") for v in views]
    images[0].save(os.path.join(args.out, "input_prepared.png"))
    for i, im in enumerate(images[1:], 1):
        im.save(os.path.join(args.out, f"input_view{i}.png"))
    return images


os.makedirs(args.out, exist_ok=True)
if args.decode_only:
    images = []
else:
    step("Preparing the picture")
    images = prepare(args.image)

step("Lade TRELLIS-image-large")
os.environ.setdefault("TORCH_HOME", os.path.join(args.weights, "torch_hub"))  # DINOv2 is cached next to the weights
import trellis.models as _tm  # noqa: E402

_load = _tm.from_pretrained
# the Gaussian and radiance-field decoders are never used here: skip them (saves RAM)
_tm.from_pretrained = lambda p, **kw: torch.nn.Identity() if ("slat_dec_gs" in p or "slat_dec_rf" in p) else _load(p, **kw)
if args.decode_only:  # the retry of the mesh step needs only the mesh decoder: no DINOv2, no flow models
    _tm.from_pretrained = lambda p, **kw: _load(p, **kw) if "slat_dec_mesh" in p else torch.nn.Identity()
    TrellisImageTo3DPipeline._init_image_cond_model = lambda self, name: self.models.__setitem__(
        "image_cond_model", torch.nn.Identity())
pipe = TrellisImageTo3DPipeline.from_pretrained(args.weights)
pipe.cpu()
TrellisImageTo3DPipeline.device = property(lambda self: torch.device("cuda"))

_active = {"m": None}


def _to_gpu(module, _inputs):  # one network on the GPU at a time
    if _active["m"] is module:
        return
    if _active["m"] is not None:
        _active["m"].to("cpu")
        torch.cuda.empty_cache()
    module.to("cuda")
    _active["m"] = module


for name, model in pipe.models.items():
    model.register_forward_pre_hook(_to_gpu)


def _drop_file_cache(folder):  # the weights were read once: let Linux forget the file pages (keeps the WSL VM small)
    for root, _, files in os.walk(folder):
        for name in files:
            try:
                fd = os.open(os.path.join(root, name), os.O_RDONLY)
                os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)
                os.close(fd)
            except OSError:
                pass


def free(*names):  # a stage is done: its networks leave RAM and GPU
    import gc

    for name in names:
        model = pipe.models.pop(name, None)
        if model is not None:
            if _active["m"] is model:
                _active["m"] = None
            if isinstance(model, torch.nn.Module):
                model.to("meta")  # frees GPU and RAM even if something else still points at the network
        del model
    gc.collect()
    torch.cuda.empty_cache()


_drop_file_cache(os.path.join(args.weights, "ckpts"))
_drop_file_cache(os.environ["TORCH_HOME"])
free("slat_decoder_gs", "slat_decoder_rf")

def _views(sampler, steps):
    """Several views: TRELLIS' tuning-free multi-image mode (each step looks at one view, or at all averaged)."""
    from contextlib import nullcontext

    if len(images) < 2:
        return nullcontext()
    return pipe.inject_sampler_multi_image(sampler, len(images), steps, mode=args.multi_mode)


def _decode_again(slat_file):
    """The mesh step needed more than the card has. With expandable_segments WSL then fails ("device not ready",
    out of memory) instead of spilling into RAM. A fresh process with PyTorch's default allocator can spill: slower,
    but it finishes (measured 26.11.2026: 25,333 cells failed, 21,698 fitted). Chisel's RAM guard still watches."""
    step("Not enough graphics memory for the mesh step: trying again with offloading to RAM")
    sys.stdout.flush()
    env = dict(os.environ, PYTORCH_CUDA_ALLOC_CONF="")
    # exec replaces this process (same PID for Chisel's watchdog) and so gives its GPU memory back first
    os.execve(sys.executable, [sys.executable, os.path.abspath(__file__), *sys.argv[1:], "--decode-only", slat_file],
              env)


slat_file = os.path.join(args.out, "slat.pt")
with torch.no_grad():
    if args.decode_only:
        free(*[n for n in list(pipe.models) if n != "slat_decoder_mesh"])
        from trellis.modules import sparse as sp

        saved = torch.load(args.decode_only)
        slat = sp.SparseTensor(feats=saved["feats"].cuda(), coords=saved["coords"].cuda())
    else:
        step(f"Reading the picture (DINOv2, {len(images)} view{'s' if len(images) > 1 else ''})")
        prepped = [pipe.preprocess_image(im) for im in images]
        prepped[0].save(os.path.join(args.out, "input_trellis.png"))
        cond = pipe.get_cond(prepped)
        cond["neg_cond"] = cond["neg_cond"][:1]
        free("image_cond_model")
        torch.manual_seed(args.seed)
        step(f"Grobe Struktur: {args.ss_steps} Schritte")
        with _views("sparse_structure_sampler", args.ss_steps):
            coords = pipe.sample_sparse_structure(cond, 1, {"steps": args.ss_steps})
        free("sparse_structure_flow_model", "sparse_structure_decoder")
        step(f"Details: {args.slat_steps} Schritte ({coords.shape[0]} Zellen)")
        with _views("slat_sampler", args.slat_steps):
            slat = pipe.sample_slat(cond, coords, {"steps": args.slat_steps})
        free("slat_flow_model")
        # a few MB on disk, so the mesh step alone can be repeated if the card runs out of memory
        torch.save({"feats": slat.feats.detach().cpu(), "coords": slat.coords.detach().cpu()}, slat_file)
    step("Erzeuge Mesh")
    try:
        mesh = pipe.decode_slat(slat, ["mesh"])["mesh"][0]
    except RuntimeError as error:
        text = str(error).lower()
        if args.decode_only or "expandable_segments" not in os.environ.get("PYTORCH_CUDA_ALLOC_CONF", "") or not (
                "out of memory" in text or "device not ready" in text or "cuda driver error" in text):
            raise
        _decode_again(slat_file)
if os.path.exists(slat_file):
    os.remove(slat_file)

v = mesh.vertices.detach().float().cpu().numpy()
f = mesh.faces.detach().cpu().numpy()
v = v @ np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], dtype=np.float32)  # TRELLIS is Z-up, glTF is Y-up
colors = None
if mesh.vertex_attrs is not None:
    c = mesh.vertex_attrs[:, :3].detach().float().clamp(0, 1).cpu().numpy()
    colors = np.concatenate([(c * 255).astype(np.uint8), np.full((len(c), 1), 255, np.uint8)], axis=1)
out = trimesh.Trimesh(v, f, vertex_colors=colors, process=False)
out.export(os.path.join(args.out, "model.glb"))
step(f"Fertig: {len(out.vertices)} Vertices, {len(out.faces)} Dreiecke, "
     f"VRAM-Spitze {torch.cuda.max_memory_allocated() / 1024 ** 3:.1f} GB")
