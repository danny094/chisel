# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Lists the image models and LoRAs ComfyUI can load, with their base model, as JSON on stdout.

Runs with ComfyUI's own Python inside its folder (no torch import, takes well under a second):
    python comfy_list.py --comfy-dir ~/ComfyUI [--extra chisel_paths.yaml ...]
The base model (sdxl / sd15 / sd2 / other) is read from the safetensors header only: the width of the
cross-attention input says which text encoder a model or LoRA was made for, so any file works, whatever its name.
"""

import argparse
import json
import os
import re
import struct
import sys

from trigger_guess import guess as guess_trigger  # same folder: the script's folder is on sys.path

CONTEXT_WIDTH = {768: "sd15", 1024: "sd2", 2048: "sdxl"}
KNOWN_LICENSES = {"sd_xl_base_1.0": "CreativeML Open RAIL++-M", "sd_xl_refiner_1.0": "CreativeML Open RAIL++-M",
                  "v1-5-pruned-emaonly": "CreativeML Open RAIL-M", "v1-5-pruned": "CreativeML Open RAIL-M"}


def header(path):
    with open(path, "rb") as fh:
        size = struct.unpack("<Q", fh.read(8))[0]
        if size > 100 * 1024 * 1024:
            raise ValueError("header too large")
        return json.loads(fh.read(size))


def base_of(head, lora):
    """The file's tensors decide; the metadata only when they say nothing (Civitai uploads often carry wrong
    metadata, e.g. a Flux LoRA tagged 'sd_1.5')."""
    for key, info in head.items():
        if key == "__metadata__" or not isinstance(info, dict):
            continue
        k = key.replace(".", "_")
        if "attn2" in k and "to_k" in k:
            shape = info.get("shape") or []
            if lora and ("lora_down" in k or "lora_A" in k or k.endswith("_down_weight")) and len(shape) == 2:
                return CONTEXT_WIDTH.get(shape[1], "other")
            if not lora and k.endswith("to_k_weight") and len(shape) == 2:
                return CONTEXT_WIDTH.get(shape[1], "other")
    names = " ".join(k for k in head if k != "__metadata__")
    if any(s in names for s in ("double_blocks", "single_blocks", "single_transformer_blocks", "double_transformer")):
        meta = head.get("__metadata__") or {}
        text = " ".join(str(meta.get(k, "")) for k in ("ss_base_model_version", "modelspec.architecture",
                                                      "ss_sd_model_name", "modelspec.title")).lower()
        return "flux2" if FLUX2_NAME.search(text) else "flux"
    if "conditioner_embedders_1" in names.replace(".", "_") or "lora_te2_" in names:
        return "sdxl"
    meta = head.get("__metadata__") or {}
    version = (meta.get("ss_base_model_version") or meta.get("modelspec.architecture") or "").lower()
    if "flux" in version:
        return "flux"
    if "xl" in version:
        return "sdxl"
    if "sd_v1" in version or "v1-5" in version or "sd-1" in version or "sd_1" in version:
        return "sd15"
    return "other"


EMBED_KEYS = re.compile(r"^(clip_l|clip_g|emb_params|string_to_param.*|\*)$")


def looks_like_embedding(head):
    tensors = {k: v for k, v in head.items() if k != "__metadata__" and isinstance(v, dict)}
    return 0 < len(tensors) <= 4 and all(EMBED_KEYS.match(k) or len(v.get("shape", [])) == 2
                                         and "lora" not in k.lower() for k, v in tensors.items())


def top_tags(meta, limit=6):
    try:
        freq = json.loads(meta.get("ss_tag_frequency") or "{}")
    except ValueError:
        return []
    counts = {}
    for group in freq.values():
        for tag, n in (group or {}).items():
            tag = tag.strip()
            if tag:
                counts[tag] = counts.get(tag, 0) + int(n)
    return [t for t, _ in sorted(counts.items(), key=lambda kv: -kv[1])[:limit]]


def describe(folder_paths, kind):
    items = []
    for name in folder_paths.get_filename_list(kind):
        if not name.lower().endswith(".safetensors"):
            continue  # .ckpt files are pickles; Chisel only offers safetensors
        path = folder_paths.get_full_path(kind, name)
        entry = {"name": name, "path": path, "size_mb": round(os.path.getsize(path) / 1048576)}
        try:
            head = header(path)
            if kind == "loras" and looks_like_embedding(head):
                continue  # an embedding in a shared folder: listed under embeddings
            meta = head.get("__metadata__") or {}
            entry["base"] = base_of(head, kind == "loras")
            title = meta.get("modelspec.title") or meta.get("ss_output_name")
            if title:
                entry["title"] = title[:80]
            licence = meta.get("modelspec.license") or KNOWN_LICENSES.get(re.sub(r"\.safetensors$", "", name.split("/")[-1]))
            if licence:
                entry["license"] = licence[:80]
            if kind == "loras":
                entry["tags"] = top_tags(meta)
                trigger = meta.get("modelspec.trigger_phrase") or meta.get("ss_activation_text")
                if trigger:
                    entry["trigger"] = trigger[:120]
                guessed = guess_trigger(meta)
                if guessed:
                    entry["trigger_guess"] = guessed
        except Exception as error:
            entry["base"] = "unknown"
            entry["error"] = str(error)[:120]
        items.append(entry)
    return items


def _embedding_tensors(path):
    """Tensor shapes of a textual-inversion embedding. .pt files are read like ComfyUI does it
    (torch.load with weights_only=True: plain tensors only, no code from the file runs)."""
    if path.lower().endswith(".safetensors"):
        head = header(path)
        return {k: v.get("shape", []) for k, v in head.items() if k != "__metadata__" and isinstance(v, dict)}
    import torch  # only needed for .pt/.bin embeddings

    data = torch.load(path, weights_only=True, map_location="cpu")
    shapes = {}

    def walk(obj, prefix=""):
        if hasattr(obj, "shape"):
            shapes[prefix or "emb"] = list(obj.shape)
        elif isinstance(obj, dict):
            for k, v in obj.items():
                walk(v, f"{prefix}.{k}" if prefix else str(k))

    walk(data)
    return shapes


def describe_embeddings(folder_paths):
    items = []
    for name in folder_paths.get_filename_list("embeddings"):
        if not name.lower().endswith((".safetensors", ".pt", ".bin")):
            continue
        path = folder_paths.get_full_path("embeddings", name)
        entry = {"name": name, "path": path, "size_kb": round(os.path.getsize(path) / 1024, 1)}
        try:
            if os.path.getsize(path) < 256:
                raise ValueError("File is empty or damaged")
            if path.lower().endswith(".safetensors") and not looks_like_embedding(header(path)):
                continue  # a LoRA in a shared folder: listed under LoRAs
            shapes = _embedding_tensors(path)
            dims = {s[-1] for s in shapes.values() if s}
            if any("clip_g" in k for k in shapes) or 1280 in dims:
                entry["base"] = "sdxl"
            elif 768 in dims:
                entry["base"] = "sd15"
            elif 1024 in dims:
                entry["base"] = "sd2"
            else:
                entry["base"] = "unknown"
            entry["vectors"] = max((s[0] for s in shapes.values() if len(s) == 2), default=None)
        except Exception as error:
            entry["base"] = "unknown"
            entry["error"] = str(error)[:120]
        items.append(entry)
    return items


FLUX2_NAME = re.compile(r"(flux[-_. ]?2|klein)", re.I)


def describe_unets(folder_paths):
    """Diffusion models without text encoder and VAE inside (FLUX.2 klein and others), with their base."""
    items = []
    for name in folder_paths.get_filename_list("diffusion_models"):
        if not name.lower().endswith(".safetensors"):
            continue
        path = folder_paths.get_full_path("diffusion_models", name)
        entry = {"name": name, "path": path, "size_mb": round(os.path.getsize(path) / 1048576)}
        try:
            head = header(path)
            keys = " ".join(k for k in head if k != "__metadata__")
            meta = head.get("__metadata__") or {}
            arch = (meta.get("modelspec.architecture") or "").lower()
            if "double_blocks" in keys or "single_blocks" in keys:
                entry["base"] = "flux2" if FLUX2_NAME.search(name) or "flux-2" in arch or "flux.2" in arch else "flux"
            else:
                entry["base"] = "other"
            entry["distilled"] = "base" not in name.lower()
        except Exception as error:
            entry["base"] = "unknown"
            entry["error"] = str(error)[:120]
        items.append(entry)
    return items


GGUF_VALUE = {0: "<B", 1: "<b", 2: "<H", 3: "<h", 4: "<I", 5: "<i", 6: "<f", 7: "<?", 10: "<Q", 11: "<q", 12: "<d"}


def gguf_architecture(path):
    """general.architecture from a GGUF file's header (no gguf package needed); None when it cannot be read."""
    with open(path, "rb") as fh:
        if fh.read(4) != b"GGUF":
            return None
        fh.read(4 + 8)  # version, tensor count
        (count,) = struct.unpack("<Q", fh.read(8))
        for _ in range(min(count, 64)):
            (n,) = struct.unpack("<Q", fh.read(8))
            key = fh.read(n).decode("utf-8", "replace")
            (kind,) = struct.unpack("<I", fh.read(4))
            if kind == 8:  # string
                (n,) = struct.unpack("<Q", fh.read(8))
                value = fh.read(n).decode("utf-8", "replace")
                if key == "general.architecture":
                    return value
            elif kind in GGUF_VALUE:
                fh.read(struct.calcsize(GGUF_VALUE[kind]))
            else:
                return None  # an array before the architecture: give up, the name decides
    return None


def describe_gguf(folder_paths):
    """Quantised diffusion models (.gguf) in the diffusion_models / unet folders, loaded by ComfyUI-GGUF."""
    items, seen = [], set()
    for kind in ("diffusion_models", "unet"):
        try:
            roots = folder_paths.get_folder_paths(kind)
        except (KeyError, AttributeError):
            continue
        for root in roots:
            if not os.path.isdir(root):
                continue
            for dirpath, _, files in os.walk(root, followlinks=True):
                for f in files:
                    if not f.lower().endswith(".gguf"):
                        continue
                    path = os.path.join(dirpath, f)
                    name = os.path.relpath(path, root).replace(os.sep, "/")
                    if name in seen:
                        continue
                    seen.add(name)
                    entry = {"name": name, "path": path, "size_mb": round(os.path.getsize(path) / 1048576),
                             "format": "gguf"}
                    try:
                        arch = (gguf_architecture(path) or "").lower()
                    except Exception as error:
                        arch, entry["error"] = "", str(error)[:120]
                    if arch.startswith("flux") or "flux" in name.lower():
                        entry["base"] = "flux2" if FLUX2_NAME.search(name) or arch == "flux2" else "flux"
                    else:
                        entry["base"] = "other"
                    items.append(entry)
    return items


def gguf_node(comfy_dir):
    """True when a ComfyUI-GGUF custom node is installed (it brings the UnetLoaderGGUF node)."""
    nodes = os.path.join(comfy_dir, "custom_nodes")
    try:
        return any("gguf" in d.lower() and os.path.isdir(os.path.join(nodes, d)) and not d.endswith(".disabled")
                   for d in os.listdir(nodes))
    except OSError:
        return False


def plain_list(folder_paths, kind):
    try:
        return [{"name": n, "size_mb": round(os.path.getsize(folder_paths.get_full_path(kind, n)) / 1048576)}
                for n in folder_paths.get_filename_list(kind) if n.lower().endswith(".safetensors")]
    except Exception:
        return []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--comfy-dir", required=True)
    ap.add_argument("--extra", action="append", default=[])
    args = ap.parse_args()
    os.chdir(args.comfy_dir)
    sys.path.insert(0, args.comfy_dir)
    import folder_paths
    from utils.extra_config import load_extra_path_config

    for path in ["extra_model_paths.yaml", *args.extra]:
        if os.path.isfile(path):
            load_extra_path_config(path)
    print(json.dumps({"checkpoints": describe(folder_paths, "checkpoints"), "loras": describe(folder_paths, "loras"),
                      "embeddings": describe_embeddings(folder_paths),
                      "unets": describe_unets(folder_paths) + describe_gguf(folder_paths),
                      "gguf_node": gguf_node(args.comfy_dir),
                      "text_encoders": plain_list(folder_paths, "text_encoders"),
                      "vaes": plain_list(folder_paths, "vae"),
                      "lora_dirs": folder_paths.get_folder_paths("loras"),
                      "embedding_dirs": folder_paths.get_folder_paths("embeddings"),
                      "folders": folders(folder_paths)}))


def folders(folder_paths):
    """Model folders per kind (first = ComfyUI's default), so Chisel knows where a download belongs."""
    out = {}
    for kind in ("checkpoints", "diffusion_models", "text_encoders", "vae", "loras", "embeddings",
                 "background_removal"):
        try:
            out[kind] = list(folder_paths.get_folder_paths(kind))
        except (KeyError, AttributeError):
            out[kind] = []
    return out


if __name__ == "__main__":
    main()
