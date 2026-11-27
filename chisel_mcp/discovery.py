# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Find local AI models on disk (by known fingerprints, never a full file listing) and bind them as backends.

Scanning is read-only. Binding writes a backend folder and is meant to be triggered by the person (viewer),
because a bound backend starts programs on this PC.
"""

import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

from .backends import wsl_path

SKIP_DIRS = {"$recycle.bin", "system volume information", "windows", "node_modules", ".git", "__pycache__",
             "steamlibrary", "steamapps", "program files", "program files (x86)", "programdata", "appdata",
             "msvc", ".venv", "venv", "site-packages", "dist-packages"}

# Each fingerprint: what it is, how to recognize it, license/region facts and whether Chisel can bind it.
FINGERPRINTS = [
    {"id": "triposr", "name": "TripoSR", "role": "generator", "inputs": ["image"], "license": "MIT",
     "regions_excluded": [], "vram_gb": 6, "template": "triposr",
     "file": re.compile(r"^model\.ckpt$", re.I), "dir": re.compile(r"triposr", re.I), "min_mb": 1000,
     "notes": "Picture to 3D, rough shape with vertex colors. Runs in the Python environment in WSL."},
    {"id": "triposg", "name": "TripoSG", "role": "generator", "inputs": ["image"],
     "license": "MIT + Tencent Hunyuan Community License (transformer and FlashVDM code)",
     "regions_excluded": ["EU", "UK", "KR"], "vram_gb": 8, "template": "triposg",
     "file": re.compile(r"^diffusion_pytorch_model\.safetensors$", re.I), "dir": re.compile(r"^transformer$", re.I),
     "parent": re.compile(r"triposg", re.I), "min_mb": 3000,
     "notes": "Detailed shape without color (then texture_project). Slower than TripoSR. Contains "
              "Tencent code: license does not apply in the EU, the UK and South Korea."},
    {"id": "hunyuan3d", "name": "Hunyuan3D", "role": "generator", "inputs": ["text", "image"],
     "license": "Tencent Hunyuan 3D Community License", "regions_excluded": ["EU", "UK", "KR"], "vram_gb": 6,
     "dir": re.compile(r"hunyuan3d", re.I), "notes": "License does not apply in the EU, the UK and South Korea."},
    {"id": "trellis", "name": "TRELLIS", "role": "generator", "inputs": ["image"], "license": "MIT",
     "regions_excluded": [], "vram_gb": 8, "template": "trellis",
     "file": re.compile(r"^pipeline\.json$", re.I), "dir": re.compile(r"^trellis", re.I), "min_mb": 0,
     "notes": "Picture to 3D with colors (Microsoft, MIT). Officially 16 GB VRAM; Chisel loads the networks one by one "
              "onto the graphics card, so 8 GB are enough."},
    {"id": "sf3d", "name": "Stable Fast 3D", "role": "generator", "inputs": ["image"],
     "license": "Stability AI Community License", "regions_excluded": [], "vram_gb": 7,
     "dir": re.compile(r"(stable[-_ ]?fast[-_ ]?3d|^sf3d$)", re.I)},
    {"id": "instantmesh", "name": "InstantMesh", "role": "generator", "inputs": ["image"], "license": "Apache-2.0",
     "regions_excluded": [], "vram_gb": 12, "dir": re.compile(r"instant[-_]?mesh", re.I)},
    {"id": "birefnet", "name": "BiRefNet (cut-out)", "role": "helper", "license": "MIT",
     "file": re.compile(r"^birefnet.*\.(safetensors|pth)$", re.I), "min_mb": 50,
     "notes": "Cuts objects out. TripoSR uses it automatically when it is found."},
    {"id": "sdxl", "name": "SDXL image model", "role": "helper", "license": "siehe Modellkarte",
     "file": re.compile(r"\.safetensors$", re.I), "dir": re.compile(r"^checkpoints$", re.I), "min_mb": 5000,
     "notes": "Makes pictures in the viewer's Image tab (through ComfyUI, with LoRAs)."},
]
VISION_HINT = re.compile(r"(llava|gemma3|gemma4|qwen.*vl|minicpm-v|moondream|bakllava|llama3\.2-vision)", re.I)


def _found_file(path):
    try:
        return round(path.stat().st_size / 1048576)
    except OSError:
        return None


def scan(roots, max_depth=7, time_limit=120, progress=None, cancel=None):
    started = time.time()
    found = {}
    partial = False
    scanned_dirs = 0

    def add(fp, path, size_mb=None):
        entry = found.setdefault(fp["id"], {k: v for k, v in fp.items() if k not in ("file", "dir", "min_mb", "parent")}
                                 | {"paths": []})
        if str(path) not in [p["path"] for p in entry["paths"]] and len(entry["paths"]) < 10:
            entry["paths"].append({"path": str(path), "size_mb": size_mb})

    for root in roots:
        base = Path(root)
        if not base.exists():
            continue
        base_depth = len(base.parts)
        for dirpath, dirnames, filenames in os.walk(base, onerror=lambda e: None):
            if cancel is not None and cancel():
                partial = True
                break
            if time.time() - started > time_limit:
                partial = True
                break
            here = Path(dirpath)
            depth = len(here.parts) - base_depth
            dirnames[:] = [] if depth >= max_depth else [d for d in dirnames if d.lower() not in SKIP_DIRS]
            scanned_dirs += 1
            if progress and scanned_dirs % 500 == 0:
                progress(min(0.9, (time.time() - started) / time_limit), f"{scanned_dirs} folders checked")
            name = here.name
            for fp in FINGERPRINTS:
                if "file" not in fp and fp.get("dir") and fp["dir"].search(name):
                    add(fp, here)
            for f in filenames:
                for fp in FINGERPRINTS:
                    if "file" in fp and fp["file"].search(f) and (not fp.get("dir") or fp["dir"].search(name)
                                                                     or fp["dir"].search(here.parent.name)) \
                            and (not fp.get("parent") or fp["parent"].search(here.parent.name)):
                        size = _found_file(here / f)
                        if size is not None and size >= fp.get("min_mb", 0):
                            add(fp, here / f, size)
            if here.parent.name == "library" and here.parent.parent.name == "registry.ollama.ai":
                entry = found.setdefault("ollama", {"id": "ollama", "name": "Ollama language models", "role": "helper",
                                                    "license": "per model", "paths": [], "models": []})
                entry["models"].append({"name": name, "vision": bool(VISION_HINT.search(name))})
                if not entry["paths"]:
                    entry["paths"].append({"path": str(here.parent), "size_mb": None})
    return {"scanned_at": time.strftime("%Y-%m-%dT%H:%M:%S"), "roots": [str(r) for r in roots],
            "partial": partial, "seconds": round(time.time() - started, 1), "dirs": scanned_dirs,
            "found": list(found.values())}


# ------------------------------------------------------------------ status
def status(findings, registry):
    """Add per finding: bound / bindable / blocked(reason) / unsupported."""
    bound = {b.id for b in registry.all()}
    out = []
    for item in findings:
        item = dict(item)
        excluded = [r.upper() for r in item.get("regions_excluded", [])]
        if registry.region and registry.region in excluded:
            item["status"], item["reason"] = "blocked", f"License excludes region {registry.region}"
        elif item["id"] in bound:
            item["status"] = "bound"
        elif item.get("template"):
            item["status"] = "bindable"
        elif item.get("role") == "helper":
            item["status"] = "helper"
        else:
            item["status"], item["reason"] = "unsupported", "No Chisel template for this model yet"
        out.append(item)
    return out


# ------------------------------------------------------------------- bind
TEMPLATES = Path(__file__).parent / "model_templates"
# TRELLIS takes several views of one object (tuning-free multi-image mode), or one sheet with views side by side
TRELLIS_VIEWS = {"max_images": 6, "sheet_arg": "--sheet"}


def _wsl(cmd, timeout=60):
    env = dict(os.environ, MSYS_NO_PATHCONV="1")
    res = subprocess.run(["wsl.exe", "-e", "bash", "-lc", cmd], capture_output=True, timeout=timeout, env=env)
    text = (res.stdout or b"").decode("utf-8", "replace").replace("\x00", "")
    return res.returncode, text.strip()


def bind(item, findings, backends_dir):
    """Create a backend folder for a found model. Raises ValueError with a readable reason."""
    if item.get("template") == "triposg":
        return bind_triposg(item, findings, backends_dir)
    if item.get("template") == "trellis":
        return bind_trellis(item, findings, backends_dir)
    if item.get("template") != "triposr":
        raise ValueError("There is no template for this model yet.")
    if shutil.which("wsl.exe") is None:
        raise ValueError("TripoSR runs through WSL, but wsl.exe was not found.")
    weights = next((p["path"] for p in item["paths"] if p["path"].lower().endswith(".ckpt")), None)
    if not weights:
        raise ValueError("No TripoSR weights (model.ckpt) found in the scan.")
    code, out = _wsl("ls -d ~/*/custom_nodes/*[Tt]ripo[Ss][Rr]*/tsr ~/*/.venv/bin/python 2>/dev/null")
    lines = [line.strip() for line in out.splitlines() if line.strip()]
    tsr = next((line for line in lines if line.endswith("/tsr")), None)
    if not tsr:
        raise ValueError("No TripoSR code (folder tsr) found in WSL.")
    code_dir = tsr.rsplit("/", 1)[0]
    comfy_dir = code_dir.split("/custom_nodes/")[0]
    python = next((line for line in lines if line.startswith(comfy_dir) and line.endswith("/python")), None)
    if not python:
        raise ValueError(f"No Python environment found next to {comfy_dir}.")
    rc, check = _wsl(f"{python} -c 'import torch,trimesh,skimage,omegaconf,einops,transformers;"
                     f"print(torch.cuda.is_available())'", timeout=180)
    if rc != 0:
        raise ValueError(f"Python environment incomplete: {check[-300:]}")
    birefnet = next((p["path"] for f in findings if f["id"] == "birefnet" for p in f["paths"]), None)
    target = Path(backends_dir) / "triposr"
    target.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(TEMPLATES / "triposr" / "run_triposr.py", target / "run_triposr.py")
    # keep the small Hugging Face config download next to the models (D:/ComfyUI/cache/huggingface if present)
    hf_home = "/tmp/chisel-hf"
    for parent in Path(weights).parents:
        if (parent / "cache" / "huggingface").is_dir():
            hf_home = wsl_path(str(parent / "cache" / "huggingface"))
            break
    command = ["wsl.exe", "-e", "env", f"HF_HOME={hf_home}", python, "{backend_dir_wsl}/run_triposr.py",
               "--code", code_dir, "--weights", wsl_path(weights), "--config", f"{code_dir}/config.yaml",
               "--image", "{image_wsl}", "--out", "{out_dir_wsl}", "--resolution", "256"]
    if birefnet:
        command += ["--birefnet", wsl_path(birefnet), "--comfy-dir", comfy_dir]
    spec = {
        "id": "triposr", "name": "TripoSR (local)", "inputs": ["image"], "outputs": ["mesh"], "vram_gb": 6,
        "typical_seconds": 75, "license": "MIT", "regions_excluded": [],
        "notes": "Picture to 3D (one view, object cut out). Rough shape, ~150k triangles with vertex colors: "
                 "then mesh_modify decimate/remesh and materials. "
                 + ("Cut-out with BiRefNet." if birefnet else "Simple cut-out, needs a plain background."),
        "command": command, "timeout_s": 900, "cuda": check.strip().endswith("True"),
        "quality": {"draft": ["--resolution", "192"], "normal": [], "high": ["--resolution", "320"]},
        "no_colors_arg": "--no-colors",
        "bound_at": time.strftime("%Y-%m-%dT%H:%M:%S"), "bound_by": "chisel models_bind",
    }
    (target / "backend.json").write_text(json.dumps(spec, indent=2, ensure_ascii=False), encoding="utf-8")
    (target / ".chisel_bound").write_text("created by Chisel", encoding="utf-8")
    return {"id": "triposr", "folder": str(target), "cuda": spec["cuda"], "birefnet": bool(birefnet)}


def bind_triposg(item, findings, backends_dir):
    if shutil.which("wsl.exe") is None:
        raise ValueError("TripoSG runs through WSL, but wsl.exe was not found.")
    transformer = next((p["path"] for p in item["paths"]), None)
    weights = str(Path(transformer).parent.parent) if transformer else None
    if not weights or not (Path(weights) / "model_index.json").is_file():
        raise ValueError("TripoSG weights incomplete (model_index.json missing).")
    code, out = _wsl("ls -d ~/*/TripoSG/triposg ~/*/venv-triposg/bin/python 2>/dev/null")
    lines = [line.strip() for line in out.splitlines() if line.strip()]
    repo = next((line.rsplit("/", 1)[0] for line in lines if line.endswith("/triposg")), None)
    python = next((line for line in lines if line.endswith("/venv-triposg/bin/python")), None)
    if not repo or not python:
        raise ValueError("TripoSG code (git clone) or Python environment venv-triposg not found in WSL.")
    rc, check = _wsl(f"{python} -c 'import torch,diffusers,peft,jaxtyping,typeguard,trimesh,skimage;"
                     f"print(torch.cuda.is_available())'", timeout=180)
    if rc != 0:
        raise ValueError(f"Python environment incomplete: {check[-300:]}")
    birefnet = next((p["path"] for f in findings if f["id"] == "birefnet" for p in f["paths"]), None)
    _, comfy = _wsl("ls -d ~/*/comfy/bg_removal_model.py 2>/dev/null")
    comfy_dir = comfy.strip().rsplit("/comfy/", 1)[0] if comfy.strip() else None
    target = Path(backends_dir) / "triposg"
    target.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(TEMPLATES / "triposg" / "run_triposg.py", target / "run_triposg.py")
    command = ["wsl.exe", "-e", python, "{backend_dir_wsl}/run_triposg.py", "--code", repo,
               "--weights", wsl_path(weights), "--image", "{image_wsl}", "--out", "{out_dir_wsl}",
               "--seed", "{seed}"]
    if birefnet and comfy_dir:
        command += ["--birefnet", wsl_path(birefnet), "--comfy-dir", comfy_dir]
    spec = {
        "id": "triposg", "name": "TripoSG (local, detailed shape)", "inputs": ["image"], "outputs": ["mesh"],
        "vram_gb": 8, "typical_seconds": 180,
        "license": "MIT + Tencent Hunyuan Community License (transformer and FlashVDM code)",
        "regions_excluded": ["EU", "UK", "KR"],
        "notes": "Picture to 3D, much more detailed geometry than TripoSR, NO color: then texture_project. "
                 "Contains Tencent code: not usable in the EU, the UK and South Korea.",
        "command": command, "timeout_s": 1800, "min_free_ram_gb": 2.5,
        "quality": {"draft": ["--steps", "25", "--octree", "8"], "normal": [], "high": ["--steps", "50", "--octree", "10"]},
        "cuda": check.strip().endswith("True"), "bound_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "bound_by": "chisel models_bind",
    }
    (target / "backend.json").write_text(json.dumps(spec, indent=2, ensure_ascii=False), encoding="utf-8")
    (target / ".chisel_bound").write_text("created by Chisel", encoding="utf-8")
    return {"id": "triposg", "folder": str(target), "cuda": spec["cuda"], "birefnet": bool(birefnet)}


def bind_trellis(item, findings, backends_dir):
    if shutil.which("wsl.exe") is None:
        raise ValueError("TRELLIS runs through WSL, but wsl.exe was not found.")
    pipeline = next((p["path"] for p in item["paths"]), None)
    weights = str(Path(pipeline).parent) if pipeline else None
    if not weights or not (Path(weights) / "ckpts").is_dir():
        raise ValueError("TRELLIS weights incomplete (folder ckpts missing).")
    code, out = _wsl("ls -d ~/*/TRELLIS/trellis ~/*/venv-trellis/bin/python 2>/dev/null")
    lines = [line.strip() for line in out.splitlines() if line.strip()]
    repo = next((line.rsplit("/", 1)[0] for line in lines if line.endswith("/trellis")), None)
    python = next((line for line in lines if line.endswith("/venv-trellis/bin/python")), None)
    if not repo or not python:
        raise ValueError("TRELLIS code (git clone) or Python environment venv-trellis not found in WSL.")
    rc, check = _wsl(f"{python} -c 'import torch,xformers,spconv,utils3d,trimesh,easydict;"
                     f"print(torch.cuda.is_available())'", timeout=180)
    if rc != 0:
        raise ValueError(f"Python environment incomplete: {check[-300:]}")
    birefnet = next((p["path"] for f in findings if f["id"] == "birefnet" for p in f["paths"]), None)
    _, comfy = _wsl("ls -d ~/*/comfy/bg_removal_model.py 2>/dev/null")
    comfy_dir = comfy.strip().splitlines()[0].rsplit("/comfy/", 1)[0] if comfy.strip() else None
    cutout_python = None
    if comfy_dir:  # BiRefNet runs in ComfyUI's own Python (its code needs a newer torch than TRELLIS)
        _, py = _wsl(f"ls {comfy_dir}/.venv/bin/python {comfy_dir}/venv/bin/python 2>/dev/null")
        cutout_python = py.strip().splitlines()[0] if py.strip() else None
    target = Path(backends_dir) / "trellis"
    target.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(TEMPLATES / "trellis" / "run_trellis.py", target / "run_trellis.py")
    command = ["wsl.exe", "-e", "env", f"TORCH_HOME={wsl_path(str(Path(weights) / 'torch_hub'))}", python,
               "{backend_dir_wsl}/run_trellis.py", "--code", repo, "--weights", wsl_path(weights),
               "--image", "{image_wsl}", "--out", "{out_dir_wsl}", "--seed", "{seed}"]
    if birefnet and comfy_dir and cutout_python:
        command += ["--birefnet", wsl_path(birefnet), "--comfy-dir", comfy_dir, "--cutout-python", cutout_python]
    spec = {
        "id": "trellis", "name": "TRELLIS (local, shape with colors)", "inputs": ["image"], "outputs": ["mesh"],
        "vram_gb": 8, "typical_seconds": 240, "license": "MIT", "regions_excluded": [],
        "notes": "Picture to 3D (Microsoft TRELLIS-image-large) with vertex colors; the networks are loaded onto the "
                 "graphics card one by one (8 GB are enough). For a texture, use texture_project afterwards.",
        "command": command, "timeout_s": 2400, "min_free_ram_gb": 2.0,
        "quality": {"draft": ["--ss-steps", "8", "--slat-steps", "8"], "normal": [],
                    "high": ["--ss-steps", "25", "--slat-steps", "25"]},
        "cuda": check.strip().endswith("True"), "bound_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "bound_by": "chisel models_bind", "views": TRELLIS_VIEWS,
    }
    (target / "backend.json").write_text(json.dumps(spec, indent=2, ensure_ascii=False), encoding="utf-8")
    (target / ".chisel_bound").write_text("created by Chisel", encoding="utf-8")
    return {"id": "trellis", "folder": str(target), "cuda": spec["cuda"], "birefnet": bool(birefnet and cutout_python)}


def refresh_bound(backends_dir):
    """Keep runner scripts of Chisel-bound backends in sync with the add-on's templates."""
    updated = []
    for marker in Path(backends_dir).glob("*/.chisel_bound"):
        folder = marker.parent
        template = TEMPLATES / folder.name
        if not template.is_dir():
            continue
        for src in template.glob("*.py"):
            dst = folder / src.name
            if not dst.exists() or dst.read_bytes() != src.read_bytes():
                shutil.copyfile(src, dst)
                updated.append(str(dst))
        spec_file = folder / "backend.json"
        try:
            spec = json.loads(spec_file.read_text(encoding="utf-8"))
            changed = False
            if folder.name == "triposr" and "quality" not in spec:
                spec["quality"] = {"draft": ["--resolution", "192"], "normal": [], "high": ["--resolution", "320"]}
                changed = True
            if folder.name == "triposr" and "no_colors_arg" not in spec:
                spec["no_colors_arg"] = "--no-colors"
                changed = True
            if folder.name == "trellis" and spec.get("views") != TRELLIS_VIEWS:
                spec["views"] = TRELLIS_VIEWS
                changed = True
            if changed:
                spec_file.write_text(json.dumps(spec, indent=2, ensure_ascii=False), encoding="utf-8")
                updated.append(str(spec_file))
        except (OSError, ValueError):
            pass
    return updated


def unbind(backend_id, backends_dir):
    target = Path(backends_dir) / backend_id
    if not (target / ".chisel_bound").is_file():
        raise ValueError("Nur von Chisel angebundene Generatoren lassen sich hier entfernen.")
    shutil.rmtree(target)
    return {"removed": backend_id}
