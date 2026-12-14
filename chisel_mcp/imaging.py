# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Image generation (text -> picture) with Stable Diffusion through a local ComfyUI in WSL.

Chisel starts ComfyUI without its web interface on its own port, sends one workflow per picture (checkpoint ->
LoRAs -> prompt -> sampler -> image) and stops it again after a few idle minutes or as soon as a 3D generator wants
the graphics card. Models and LoRAs are the ones ComfyUI already knows (its extra_model_paths.yaml) plus folders the
person adds in the viewer. Pictures are stored per project in images/ with everything needed to make them again.

The person connects ComfyUI in the viewer ("Bild" tab); agents only list and generate (image_models,
image_generate), like the 3D generators.
"""

import collections
import json
import os
import random
import re
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from . import backends
from .backends import BackendError, free_ram_gb, wsl_path
from .lora_triggers import LoraTriggers

TEMPLATE_DIR = Path(__file__).parent / "model_templates" / "comfy"
PORT = 8190  # not ComfyUI's default 8188, so a ComfyUI the person runs themself is left alone
IDLE_STOP_S = 180  # stop ComfyUI (frees VRAM and the WSL memory) after this long without a picture
MIN_FREE_RAM_GB = 2.0
IMAGE_ID = re.compile(r"^i\d{4}$")
SAMPLERS = ("dpmpp_2m", "dpmpp_2m_sde", "dpmpp_sde", "dpmpp_3m_sde", "euler", "euler_ancestral", "lcm", "ddim",
            "uni_pc")
SCHEDULERS = ("karras", "normal", "sgm_uniform", "exponential", "simple")
FAST_MODEL = re.compile(r"(lightning|turbo|hyper|dmd2?\b|lcm)", re.I)


def preset_for(name, base, title=""):
    """Sampler settings that fit a checkpoint. Distilled models (Lightning, Turbo, Hyper, DMD2, LCM) need few steps
    and a low CFG; with normal settings they give burnt pictures."""
    if base == "flux2":  # FLUX.2 klein: the distilled model needs 4 steps and no CFG, the base model ~20 / 5
        if "base" in name.lower():
            return {"kind": "flux2", "label": "FLUX.2 klein Base", "steps": {"draft": 14, "normal": 20, "high": 30},
                    "cfg": 5.0, "sampler": "euler", "scheduler": "simple", "clip_skip": 1}
        return {"kind": "flux2", "label": "FLUX.2 klein (4 Schritte)", "steps": {"draft": 4, "normal": 4, "high": 6},
                "cfg": 1.0, "sampler": "euler", "scheduler": "simple", "clip_skip": 1}
    if base == "flux":  # FLUX.1: [dev] ~20 steps with "guidance" 3.5 (no real CFG), [schnell] 4 steps
        if "schnell" in name.lower():
            return {"kind": "flux", "label": "FLUX.1 [schnell] (4 Schritte)", "steps": {"draft": 4, "normal": 4, "high": 6},
                    "cfg": 1.0, "sampler": "euler", "scheduler": "simple", "clip_skip": 1}
        return {"kind": "flux", "label": "FLUX.1 [dev] (Guidance 3,5)", "steps": {"draft": 12, "normal": 20, "high": 28},
                "cfg": 3.5, "sampler": "euler", "scheduler": "simple", "clip_skip": 1}
    text = f"{name} {title or ''}"
    fast = FAST_MODEL.search(text)
    if fast and fast.group(1).lower() == "lcm":
        return {"kind": "lcm", "label": "LCM (wenige Schritte)", "steps": {"draft": 4, "normal": 6, "high": 8},
                "cfg": 1.5, "sampler": "lcm", "scheduler": "sgm_uniform", "clip_skip": 1}
    if fast:
        word = {"hyper": "Hyper-SD", "dmd": "DMD2", "dmd2": "DMD2"}.get(fast.group(1).lower(),
                                                                         fast.group(1).capitalize())
        return {"kind": "fast", "label": f"{word} (wenige Schritte)",
                "steps": {"draft": 4, "normal": 6, "high": 8}, "cfg": 2.0, "sampler": "dpmpp_sde",
                "scheduler": "karras", "clip_skip": 1}
    return {"kind": "standard", "label": "Standard", "steps": {"draft": 14, "normal": 25, "high": 40},
            "cfg": 6.5 if base == "sdxl" else 7.0, "sampler": "dpmpp_2m", "scheduler": "karras", "clip_skip": 1}


SIZES = {"sdxl": [(1024, 1024), (832, 1216), (1216, 832), (896, 1152), (1152, 896)],
         "sd15": [(512, 512), (512, 768), (768, 512)], "sd2": [(768, 768), (576, 896), (896, 576)],
         "flux2": [(1024, 1024), (832, 1216), (1216, 832), (768, 768), (1536, 1024)],
         "flux": [(1024, 1024), (832, 1216), (1216, 832), (768, 768), (1344, 768)]}
SUPPORTED_BASES = ("sdxl", "sd15", "sd2", "flux2", "flux")
BASE_NAMES = {"sdxl": "SDXL", "sd15": "SD 1.5", "sd2": "SD 2", "flux": "Flux.1", "flux2": "FLUX.2 klein",
              "other": "unbekannt", "unknown": "unbekannt"}
# appended for a view sheet; worded for any subject (figure, prop, animal, vehicle), not only characters
SHEET_PROMPT = ("turnaround reference sheet of the same subject, three views side by side from left to right: "
                "front view, side view, back view, whole subject visible in every view, same scale, "
                "plain light grey background, no text, no labels")
FLUX2_TEXT_ENCODER = re.compile(r"qwen[_-]?3[_-]?4b", re.I)
FLUX2_VAE = re.compile(r"flux[-_.]?2.*vae|vae.*flux[-_.]?2", re.I)
# FLUX.1 needs two text encoders (T5-XXL and CLIP-L) and its own VAE (ae.safetensors, also shipped as flux_vae)
FLUX1_T5 = re.compile(r"(?<!um)t5[-_]?xxl", re.I)
FLUX1_CLIP_L = re.compile(r"(^|[/_-])clip[-_]?l(\.|_|$)", re.I)
FLUX1_VAE = re.compile(r"(^|/)(ae|flux[-_.]?1?[-_.]?vae|flux[-_]?ae)\.safetensors$", re.I)


def _wsl(cmd, timeout=60):
    env = dict(os.environ, MSYS_NO_PATHCONV="1")
    res = subprocess.run(["wsl.exe", "-e", "bash", "-lc", cmd], capture_output=True, timeout=timeout, env=env,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    text = (res.stdout or b"").decode("utf-8", "replace").replace("\x00", "")
    return res.returncode, text.strip(), (res.stderr or b"").decode("utf-8", "replace").strip()


def _quote(text):
    return "'" + str(text).replace("'", "'\\''") + "'"


def wsl_usable():
    """True when WSL is installed AND has a Linux distribution. Windows 11 always ships a wsl.exe stub, so its
    presence alone means nothing."""
    import shutil

    if shutil.which("wsl.exe") is None:
        return False
    try:
        return subprocess.run(["wsl.exe", "-e", "true"], capture_output=True, timeout=30,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def _native_python(comfy_dir):
    """Python of a ComfyUI installed directly on Windows: own venv, or the portable build's python_embeded."""
    d = Path(comfy_dir)
    for cand in (d / ".venv" / "Scripts" / "python.exe", d / "venv" / "Scripts" / "python.exe",
                 d.parent / "python_embeded" / "python.exe", d.parent / "python_embedded" / "python.exe"):
        if cand.is_file():
            return str(cand)
    return None


def _is_comfy(d):
    return (d / "main.py").is_file() and (d / "comfy").is_dir()


def find_windows_comfy(extra_roots=()):
    """ComfyUI installed directly on Windows. Returns candidates as dicts (comfy_dir, python, kind, extra_configs,
    extra_args), best first. Looks at: folders the person names, the ComfyUI Desktop app, and ComfyUI /
    ComfyUI_windows_portable folders in the usual places (profile, Documents, Desktop, Downloads, drive roots and
    one level below them)."""
    found, seen = [], set()

    def add(comfy_dir, kind, python=None, extra_configs=(), extra_args=()):
        comfy_dir = Path(comfy_dir)
        key = str(comfy_dir).lower()
        python = python or _native_python(comfy_dir)
        if key in seen or not python or not _is_comfy(comfy_dir):
            return
        seen.add(key)
        found.append({"comfy_dir": str(comfy_dir), "python": python, "kind": kind,
                      "extra_configs": [str(c) for c in extra_configs if Path(c).is_file()],
                      "extra_args": list(extra_args)})

    def probe(d, kind="folder"):
        d = Path(d)
        for c in (d, d / "ComfyUI"):  # the folder itself, or a portable root holding ComfyUI\ + python_embeded\
            try:
                if _is_comfy(c):
                    add(c, "portable" if (c.parent / "python_embeded").is_dir() else kind)
            except OSError:
                pass

    for root in extra_roots:
        probe(root, "named")

    # ComfyUI Desktop: code inside the app, Python venv and models in the chosen base folder
    appdata, local = os.environ.get("APPDATA"), os.environ.get("LOCALAPPDATA")
    if appdata and local:
        try:
            desk = json.loads((Path(appdata) / "ComfyUI" / "config.json").read_text(encoding="utf-8"))
            base = Path(desk.get("basePath") or "")
        except (OSError, ValueError):
            base = None
        if base and str(base):
            for code in sorted((Path(local) / "Programs").glob("*omfy*/resources/ComfyUI")):
                add(code, "desktop", python=_native_python(base),
                    extra_configs=[Path(appdata) / "ComfyUI" / "extra_models_config.yaml"],
                    extra_args=["--base-directory", str(base)])

    home = Path.home()
    places = [home, home / "Documents", home / "Desktop", home / "Downloads"]
    for letter in "CDEFGH":
        drive = Path(f"{letter}:/")
        if drive.exists():
            places.append(drive)
    for place in places:
        try:
            children = [c for c in place.iterdir() if c.is_dir() and "comfy" in c.name.lower()]
        except OSError:
            continue
        for child in children:
            probe(child)
        for child in [c for c in place.iterdir() if c.is_dir()] if place.anchor == str(place) else []:
            try:
                for grand in child.iterdir():
                    if grand.is_dir() and "comfy" in grand.name.lower():
                        probe(grand)
            except OSError:
                continue
    return found


def wsl_network():
    """How Windows reaches a server inside WSL. WSL 2 forwards 127.0.0.1 to Windows unless the person switched
    that off in %USERPROFILE%\\.wslconfig (localhostForwarding=false, NAT mode); then only the WSL VM's own
    address works, which is a host-only virtual network (not the LAN)."""
    mode, forwarding = "nat", True
    try:
        text = (Path.home() / ".wslconfig").read_text(encoding="utf-8", errors="replace")
        m = re.search(r"^\s*networkingMode\s*=\s*(\w+)", text, re.M | re.I)
        if m:
            mode = m.group(1).lower()
        m = re.search(r"^\s*localhostForwarding\s*=\s*(\w+)", text, re.M | re.I)
        if m:
            forwarding = m.group(1).lower() not in ("false", "0", "no")
    except OSError:
        pass
    return {"mode": mode, "localhost_forwarding": forwarding or mode == "mirrored"}


class ImageStudio:
    def __init__(self, app):
        self.app = app
        self.triggers = LoraTriggers(self)
        self._lock = threading.RLock()
        self._proc = None
        self._port = PORT
        self._line = ""
        self._tail = collections.deque(maxlen=40)  # last lines of ComfyUI's output, for error messages
        self._step = None
        self._last_used = 0.0
        self._busy = False
        threading.Thread(target=self._idle_watch, name="chisel-comfy-idle", daemon=True).start()
        backends.before_gpu.append(self._yield_gpu)

    # ------------------------------------------------------------ config
    @property
    def config_file(self):
        return self.app.backends_dir() / "imaging.json"

    @property
    def paths_file(self):
        return self.app.backends_dir() / "chisel_comfy_paths.yaml"

    def config(self):
        try:
            return json.loads(self.config_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def _save_config(self, cfg):
        self.config_file.parent.mkdir(parents=True, exist_ok=True)
        self.config_file.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")

    def _bind_wsl(self):
        code, out, _ = _wsl("for d in ~/*/; do [ -f \"$d/main.py\" ] && [ -d \"$d/comfy\" ] && echo \"${d%/}\"; done")
        dirs = [line for line in out.splitlines() if line.startswith("/")]
        if not dirs:
            return None, "no ComfyUI in WSL (looked for ~/*/main.py with comfy/)"
        comfy_dir = dirs[0]
        _, py, _ = _wsl(f"ls {comfy_dir}/.venv/bin/python {comfy_dir}/venv/bin/python 2>/dev/null")
        python = py.splitlines()[0] if py else None
        if not python:
            return None, f"no Python environment (.venv or venv) in {comfy_dir} (WSL)"
        rc, _, err = _wsl(f"{python} -c 'import torch, aiohttp, safetensors'", timeout=120)
        if rc != 0:
            return None, f"ComfyUI's Python in WSL cannot load torch/aiohttp: {err[-300:]}"
        return {"runtime": "wsl", "kind": "wsl", "comfy_dir": comfy_dir, "python": python,
                "extra_configs": [], "extra_args": []}, None

    def _bind_windows(self, roots):
        problems = []
        for cand in find_windows_comfy(roots):
            try:
                res = subprocess.run([cand["python"], "-c", "import torch, aiohttp, safetensors"], capture_output=True,
                                     timeout=120, cwd=cand["comfy_dir"],
                                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            except (OSError, subprocess.SubprocessError) as error:
                problems.append(f"{cand['comfy_dir']}: {error}")
                continue
            if res.returncode == 0:
                return dict(cand, runtime="windows"), None
            err = (res.stderr or b"").decode("utf-8", "replace").strip()
            problems.append(f"{cand['comfy_dir']}: Python cannot load torch/aiohttp ({err[-200:]})")
        return None, "; ".join(problems) or "no ComfyUI on Windows (Desktop app, portable build or a folder with " \
                                            "main.py and comfy\\ plus a venv)"

    def bind(self, path=None, runtime=None):
        """Find ComfyUI and list its models. Two ways: in WSL (folder with main.py and comfy/, own venv) or directly
        on Windows (ComfyUI Desktop, the portable build, or a folder with its own venv). `runtime` forces one way
        ("wsl" / "windows"); `path` names a Windows ComfyUI folder. Without both: WSL first, then Windows."""
        roots = [path] if path else []
        tried = []
        found = None
        if runtime in (None, "wsl") and not path:
            if wsl_usable():
                found, why = self._bind_wsl()
            else:
                why = "WSL not installed or without a Linux distribution"
            if not found:
                tried.append(f"WSL: {why}")
        if not found and runtime in (None, "windows"):
            found, why = self._bind_windows(roots)
            if not found:
                tried.append(f"Windows: {why}")
        if not found:
            raise ValueError("No usable ComfyUI found. " + " | ".join(tried) +
                             ". Set it up: setup\\chisel_setup.cmd in the add-on folder.")
        cfg = self.config()
        for key in ("runtime", "kind", "comfy_dir", "python", "extra_configs", "extra_args"):
            cfg[key] = found[key]
        cfg["bound_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        cfg.setdefault("lora_dirs", [])
        self._save_config(cfg)
        self.refresh()
        self.app.events.publish("images", {"bound": True})
        return self.status()

    # one place that knows both ways: paths and commands for WSL or for Windows itself
    @staticmethod
    def _runtime(cfg):
        return cfg.get("runtime") or "wsl"  # installs bound before 0.35 were WSL

    def _p(self, cfg, path):
        return wsl_path(path) if self._runtime(cfg) == "wsl" else str(Path(path))

    def _exec(self, cfg, args, timeout=120):
        """Run ComfyUI's Python with args (paths already converted) in its folder; returns (rc, stdout, stderr)."""
        if self._runtime(cfg) == "wsl":
            return _wsl(f"cd {_quote(cfg['comfy_dir'])} && {cfg['python']} " + " ".join(_quote(a) for a in args),
                        timeout=timeout)
        res = subprocess.run([cfg["python"], *args], capture_output=True, timeout=timeout, cwd=cfg["comfy_dir"],
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return (res.returncode, (res.stdout or b"").decode("utf-8", "replace").strip(),
                (res.stderr or b"").decode("utf-8", "replace").strip())

    def unbind(self):
        self.stop()
        self.config_file.unlink(missing_ok=True)
        self.app.events.publish("images", {"bound": False})
        return {"unbound": True}

    def _write_paths(self, cfg):
        lines = ["# written by Chisel: extra LoRA folders the person added in the viewer"]
        for i, folder in enumerate(cfg.get("lora_dirs", [])):
            lines += [f"chisel_{i}:", f"  base_path: {json.dumps(self._p(cfg, folder))}", "  loras: .",
                      "  embeddings: ."]  # one added folder may hold LoRAs and embeddings
        if len(lines) == 1:
            lines.append("{}")  # ComfyUI cannot read an empty file
        self.paths_file.parent.mkdir(parents=True, exist_ok=True)
        self.paths_file.write_text("\n".join(lines) + "\n", encoding="utf-8")

    def refresh(self):
        """Read the model and LoRA list again (after a new download or an added folder)."""
        cfg = self.config()
        if not cfg.get("comfy_dir"):
            raise ValueError("ComfyUI is not connected yet.")
        self._write_paths(cfg)
        args = [self._p(cfg, TEMPLATE_DIR / "comfy_list.py"), "--comfy-dir", cfg["comfy_dir"]]
        for extra in [*cfg.get("extra_configs", []), self.paths_file]:
            args += ["--extra", self._p(cfg, extra)]
        rc, out, err = self._exec(cfg, args, timeout=120)
        if rc != 0:
            raise ValueError(f"Modellliste fehlgeschlagen: {(err or out)[-300:]}")
        catalog = json.loads(out.splitlines()[-1])
        cfg["catalog"] = catalog
        cfg["listed_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        self._save_config(cfg)
        if self._proc is not None:  # ComfyUI reads its folders at start: restart for new LoRAs
            self.stop()
        self.app.events.publish("images", {"refreshed": True})
        return self.catalog()

    def add_lora_dir(self, path):
        p = Path(str(path or "").strip().strip('"'))
        if not str(p) or not p.exists():
            raise ValueError(f"Not found: {path}")
        folder = p if p.is_dir() else p.parent
        if p.is_file() and p.suffix.lower() not in (".safetensors", ".pt"):
            raise ValueError("LoRAs as .safetensors, embeddings as .safetensors or .pt")
        cfg = self.config()
        if not cfg.get("comfy_dir"):
            raise ValueError("ComfyUI is not connected yet.")
        dirs = cfg.setdefault("lora_dirs", [])
        def norm(p):
            return str(p).replace("\\", "/").rstrip("/").lower()

        known = [self._p(cfg, d) for d in dirs] + (cfg.get("catalog") or {}).get("lora_dirs", [])
        if norm(self._p(cfg, folder)) not in [norm(k) for k in known]:
            dirs.append(str(folder))
            self._save_config(cfg)
        return self.refresh()

    def remove_lora_dir(self, path):
        cfg = self.config()
        cfg["lora_dirs"] = [d for d in cfg.get("lora_dirs", []) if d != path]
        self._save_config(cfg)
        return self.refresh()

    def catalog(self):
        cfg = self.config()
        cat = cfg.get("catalog") or {}
        models = []
        for m in cat.get("checkpoints", []):
            base = m.get("base", "unknown")
            entry = {"name": m["name"], "base": base, "base_name": BASE_NAMES.get(base, base),
                     "size_mb": m.get("size_mb"), "license": m.get("license") or "siehe Modellkarte",
                     "usable": base in SUPPORTED_BASES}
            if m.get("title"):
                entry["title"] = m["title"]
            entry["preset"] = preset_for(m["name"], base, m.get("title"))
            if not entry["usable"]:
                entry["reason"] = f"Chisel does not support {entry['base_name']} checkpoints yet (SDXL, SD 1.5, SD 2; FLUX as separate files)"
            models.append(entry)
        # diffusion models without encoder/VAE inside: FLUX.2 klein needs Qwen3-4B and the FLUX.2 VAE next to it
        encoders = [t["name"] for t in cat.get("text_encoders", []) if FLUX2_TEXT_ENCODER.search(t["name"])]
        encoders.sort(key=lambda n: ("fp4" in n.lower(), n))  # Turing and older cannot compute fp4
        vaes = [v["name"] for v in cat.get("vaes", []) if FLUX2_VAE.search(v["name"])]
        t5s = sorted((t["name"] for t in cat.get("text_encoders", []) if FLUX1_T5.search(t["name"])),
                     key=lambda n: ("fp16" in n.lower() or "fp32" in n.lower(), n))  # fp8 first: half the RAM
        clip_ls = [t["name"] for t in cat.get("text_encoders", []) if FLUX1_CLIP_L.search(t["name"])]
        vaes1 = [v["name"] for v in cat.get("vaes", []) if FLUX1_VAE.search(v["name"]) and not FLUX2_VAE.search(v["name"])]
        for m in cat.get("unets", []):
            if m.get("base") not in ("flux2", "flux"):
                continue  # video/audio models in the same folder are not image models
            base = m["base"]
            entry = {"name": m["name"], "base": base, "base_name": BASE_NAMES.get(base, base),
                     "size_mb": m.get("size_mb"), "loader": "unet", "format": m.get("format", "safetensors"),
                     "license": "siehe Modellkarte",
                     "usable": base == "flux2" and bool(encoders) and bool(vaes),
                     "preset": preset_for(m["name"], base)}
            if base == "flux2" and "9b" in m["name"].lower():
                entry.update(usable=False, license="FLUX Non-Commercial License",
                             reason="FLUX.2 klein 9B needs another text encoder: not supported yet")
            elif base == "flux2":
                entry["license"] = "Apache-2.0" if "4b" in m["name"].lower() else "siehe Modellkarte"
                entry["text_encoder"] = encoders[0] if encoders else None
                entry["vae"] = vaes[0] if vaes else None
                if not encoders:
                    entry["reason"] = "Text encoder qwen_3_4b.safetensors missing (ComfyUI folder text_encoders)"
                elif not vaes:
                    entry["reason"] = "flux2-vae.safetensors missing (ComfyUI folder vae)"
            else:  # FLUX.1 [dev] / [schnell]: T5-XXL + CLIP-L + ae VAE; a .gguf needs the ComfyUI-GGUF node
                schnell = "schnell" in m["name"].lower()
                entry.update(base_name="FLUX.1 [schnell]" if schnell else "FLUX.1 [dev]",
                             license="Apache-2.0" if schnell else "FLUX.1 [dev] Non-Commercial License",
                             text_encoder=t5s[0] if t5s else None, clip_l=clip_ls[0] if clip_ls else None,
                             vae=vaes1[0] if vaes1 else None)
                missing = [] if t5s else ["T5-XXL text encoder (e.g. t5xxl_fp8_e4m3fn.safetensors, folder text_encoders)"]
                if not clip_ls:
                    missing.append("clip_l.safetensors (folder text_encoders)")
                if not vaes1:
                    missing.append("FLUX.1 VAE ae.safetensors (folder vae)")
                if entry["format"] == "gguf" and not cat.get("gguf_node"):
                    missing.append("the ComfyUI-GGUF custom node for .gguf files")
                entry["usable"] = not missing
                if missing:
                    entry["reason"] = "Missing for FLUX.1: " + "; ".join(missing)
            models.append(entry)
        loras = [{k: v for k, v in dict(l, base_name=BASE_NAMES.get(l.get("base"), l.get("base"))).items()
                  if k != "path"} | {"folder": re.split(r"[\\/](?=[^\\/]*$)", l.get("path", ""))[0]}
                 for l in cat.get("loras", [])]
        self.triggers.annotate(loras)
        embeddings = []
        for e in cat.get("embeddings", []):
            stem = re.sub(r"\.(safetensors|pt|bin)$", "", e["name"], flags=re.I)
            item = {k: v for k, v in e.items() if k != "path"}
            item.update(base_name=BASE_NAMES.get(e.get("base"), e.get("base")), word=stem.split("/")[-1],
                        token=f"embedding:{stem}", folder=re.split(r"[\\/](?=[^\\/]*$)", e.get("path", ""))[0])
            if re.search(r"[\s,()]", stem):
                item["error"] = "Name with a space, comma or bracket: please rename the file"
            embeddings.append(item)
        return {"models": models, "loras": loras, "embeddings": embeddings,
                "lora_dirs_added": cfg.get("lora_dirs", []),
                "sizes": {k: [list(s) for s in v] for k, v in SIZES.items()},
                "samplers": list(SAMPLERS), "schedulers": list(SCHEDULERS), "listed_at": cfg.get("listed_at")}

    def status(self):
        cfg = self.config()
        data = {"bound": bool(cfg.get("comfy_dir")), "running": self._alive(), "busy": self._busy}
        if cfg.get("comfy_dir"):
            data["comfy_dir"] = cfg["comfy_dir"]
            data["runtime"] = self._runtime(cfg)
            data["kind"] = cfg.get("kind", "wsl")
            data["address"] = self.address_info(cfg)
            data.update(self.catalog())
        else:
            data["hint"] = "In the viewer, click 'Connect ComfyUI' in the Image tab."
        return data

    # ------------------------------------------------------------ ComfyUI process
    def _alive(self):
        return self._proc is not None and self._proc.poll() is None

    def address_info(self, cfg=None):
        """Where Chisel talks to ComfyUI and why (shown in image_models / the viewer, so nobody has to guess).
        Order: "comfy_host" in imaging.json (set by hand) > Windows ComfyUI: 127.0.0.1 > WSL with localhost
        forwarding (WSL 2 default, mirrored mode): 127.0.0.1 > WSL without forwarding: the WSL VM's own address
        (host-only virtual network, asked from WSL at each start)."""
        cfg = cfg if cfg is not None else self.config()
        if cfg.get("comfy_host"):
            host, why = cfg["comfy_host"], "set by hand (comfy_host in imaging.json)"
        elif self._runtime(cfg) == "windows":
            host, why = "127.0.0.1", "ComfyUI runs directly on Windows on this PC"
        else:
            net = wsl_network()
            if net["localhost_forwarding"]:
                host = "127.0.0.1"
                why = (f"ComfyUI runs in WSL ({net['mode']}); WSL forwards 127.0.0.1 to Windows")
            else:
                host = getattr(self, "_wsl_ip", None) or "(WSL address, found at start)"
                why = "localhostForwarding=false in .wslconfig: Chisel uses the address of the WSL VM (this PC only)"
        return {"host": host, "port": self._port, "url": f"http://{host}:{self._port}", "why": why,
                "listens_only_locally": True}

    def _host(self, cfg=None):
        cfg = cfg if cfg is not None else self.config()
        if cfg.get("comfy_host"):
            return cfg["comfy_host"]
        if cfg.get("comfy_dir") and self._runtime(cfg) == "wsl" and not wsl_network()["localhost_forwarding"]:
            if not getattr(self, "_wsl_ip", None):
                _, out, _ = _wsl("hostname -I", timeout=30)
                self._wsl_ip = (out.split() or ["127.0.0.1"])[0]
            return self._wsl_ip
        return "127.0.0.1"

    def _url(self, path):
        return f"http://{self._host()}:{self._port}{path}"

    def _http(self, path, body=None, timeout=10, raw=False):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self._url(path), data=data, method="POST" if data is not None else "GET",
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as res:
            payload = res.read()
        return payload if raw else json.loads(payload or b"{}")

    def _ready(self, timeout=2):
        try:
            stats = self._http("/system_stats", timeout=timeout)
            # ours only if started with THIS installation's paths file: another Chisel (a second Blender, a test
            # server) must never stop or reuse it
            argv = [str(a).replace("\\", "/").lower() for a in stats.get("system", {}).get("argv", [])]
            return any(str(self.paths_file).replace("\\", "/").lower() == a or wsl_path(self.paths_file).lower() == a
                       for a in argv)
        except (OSError, ValueError, urllib.error.URLError):
            return False

    def _reader(self, proc):
        buf = ""
        while True:
            ch = proc.stdout.read(1)
            if not ch:
                break
            if ch in "\r\n":
                if buf.strip():
                    self._line = buf.strip()[-200:]
                    if "%|" not in buf:  # keep real messages, not every progress bar refresh
                        self._tail.append(re.sub(r"\x1b\[[0-9;]*m", "", buf.strip())[-300:])
                    m = re.search(r"(\d+)/(\d+) \[", buf)
                    if m:
                        self._step = (int(m.group(1)), int(m.group(2)))
                buf = ""
            else:
                buf += ch

    def _last_error(self):
        lines = list(self._tail)
        hits = [l for l in lines if re.search(r"error|exception|traceback|killed|out of memory", l, re.I)]
        return " | ".join((hits or lines)[-4:])[-600:] or "no output"

    def _pick_port(self):
        """Our own ComfyUI (e.g. started before Blender restarted) on one of the ports, else the first free one."""
        import socket

        free = None
        for port in range(PORT, PORT + 10):
            self._port = port
            if self._ready(timeout=1):
                return port, True
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.settimeout(0.5)
                if s.connect_ex((self._host(), port)) != 0 and free is None:
                    free = port
        if free is None:
            raise BackendError(f"No free port between {PORT} and {PORT + 9} for ComfyUI")
        self._port = free
        return free, False

    def _start(self, job, update):
        cfg = self.config()
        if self._alive() and self._ready():
            return
        _, ours = self._pick_port()
        if ours:
            return
        self._write_paths(cfg)
        # ComfyUI listens only on the address Chisel talks to (never 0.0.0.0): not reachable from the network
        args = ["main.py", "--listen", self._host(cfg), "--port", str(self._port), "--disable-auto-launch"]
        for extra in cfg.get("extra_configs", []):
            args += ["--extra-model-paths-config", self._p(cfg, extra)]
        args += ["--extra-model-paths-config", self._p(cfg, self.paths_file), *cfg.get("extra_args", [])]
        # pinned host buffers read model files straight into the GPU; on Windows drives mounted in WSL (9p) that
        # read failed now and then ("HostBuffer.read_file_slice failed", FLUX.2 cold starts). Without pinning
        # ComfyUI reads normally and locks no RAM. Override per install with "comfy_args" in imaging.json.
        args += cfg.get("comfy_args", ["--disable-pinned-memory"])
        if self._runtime(cfg) == "wsl":
            command, cwd = ["wsl.exe", "--cd", cfg["comfy_dir"], "-e", cfg["python"], *args], None
        else:
            command, cwd = [cfg["python"], *args], cfg["comfy_dir"]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        env = dict(os.environ, PYTHONIOENCODING="utf-8")
        self._proc = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, cwd=cwd,
                                      env=env, encoding="utf-8", errors="replace", creationflags=flags)
        threading.Thread(target=self._reader, args=(self._proc,), daemon=True).start()
        started = time.time()
        while not self._ready():
            if job.cancel_event.is_set():
                self.stop()
                raise BackendError("cancelled")
            if not self._alive():
                raise BackendError(f"ComfyUI quit while starting: {self._last_error()}")
            if time.time() - started > 180:
                self.stop()
                raise BackendError("ComfyUI does not start (3 minutes without an answer)")
            update(0.03, f"Starting ComfyUI · {self._line[:120]}")
            time.sleep(1)

    def stop(self):
        with self._lock:
            proc, self._proc = self._proc, None
        if proc is None and not self._ready():
            return
        try:
            if proc is not None:
                proc.kill()
        except OSError:
            pass
        cfg = self.config()
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            if self._runtime(cfg) == "wsl":
                subprocess.run(["wsl.exe", "-e", "pkill", "-f",
                                f"main.py --listen \\S+ --port {self._port} .*{re.escape(wsl_path(self.paths_file))}"],
                               capture_output=True, timeout=20, creationflags=flags)
            else:  # a leftover from before a Blender restart: find it by THIS installation's paths file
                needle = str(self.paths_file).replace("'", "''")
                subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                                "Get-CimInstance Win32_Process -Filter \"Name like 'python%'\" | Where-Object { "
                                f"$_.CommandLine -like '*--port {self._port} *' -and "
                                f"$_.CommandLine.Contains('{needle}') }} | "
                                "ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"],
                               capture_output=True, timeout=30, creationflags=flags)
        except (OSError, subprocess.SubprocessError):
            pass
        self.app.events.publish("images", {"stopped": True})

    def _yield_gpu(self):
        """A 3D generator is about to use the graphics card: ComfyUI must give its memory back first."""
        if self._alive() or self._ready():
            self.stop()

    def _idle_watch(self):
        while True:
            time.sleep(15)
            if self._busy or time.time() - self._last_used < IDLE_STOP_S:
                continue
            if self._alive() or self._ready():  # ours: started by this Chisel or left over from before a restart
                self.stop()

    # ------------------------------------------------------------ pictures
    def _dir(self, project=None):
        folder = (project or self.app.project).root / "images"
        folder.mkdir(parents=True, exist_ok=True)
        return folder

    def _index(self, project=None):
        try:
            return json.loads((self._dir(project) / "images.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []

    def history(self, limit=40):
        return list(reversed(self._index()))[:limit]

    def image(self, image_id):
        return next((i for i in self._index() if i["id"] == image_id), None)

    def image_file(self, image_id):
        if not IMAGE_ID.match(image_id or ""):
            return None
        path = self._dir() / f"{image_id}.png"
        return path if path.is_file() else None

    def _highest(self, project, items):  # the highest number ever given here (last_id.txt keeps deleted ones)
        try:
            given = int((self._dir(project) / "last_id.txt").read_text(encoding="utf-8").strip() or 0)
        except (OSError, ValueError):
            given = 0
        return max([int(i["id"][1:]) for i in items] + [given])

    def delete(self, image_id):
        items = self._index()
        keep = [i for i in items if i["id"] != image_id]
        if len(keep) == len(items):
            return None
        (self._dir() / "last_id.txt").write_text(str(self._highest(None, items)), encoding="utf-8")
        (self._dir() / "images.json").write_text(json.dumps(keep, indent=1, ensure_ascii=False), encoding="utf-8")
        (self._dir() / f"{image_id}.png").unlink(missing_ok=True)
        self.app.events.publish("images", {"deleted": image_id})
        return {"deleted": image_id}

    def settings(self):
        try:
            return json.loads((self._dir() / "settings.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def save_settings(self, data):
        keep = {k: data[k] for k in ("model", "loras", "embeddings", "samplers", "negative", "quality", "size",
                                     "prompt", "sheet") if k in data}
        (self._dir() / "settings.json").write_text(json.dumps(keep, indent=1, ensure_ascii=False), encoding="utf-8")
        return keep

    def _check(self, a):
        cat = self.catalog()
        if not self.config().get("comfy_dir"):
            raise ValueError("ComfyUI is not connected. The person clicks \'Connect ComfyUI\' in the viewer\'s "
                             "Image tab.")
        prompt = (a.get("prompt") or "").strip()
        if not prompt:
            raise ValueError("prompt missing")
        usable = [m for m in cat["models"] if m["usable"]]
        if not usable:
            raise ValueError("No usable image model (SDXL / SD 1.5 / SD 2 / FLUX) found.")
        name = a.get("model") or self.settings().get("model") or usable[0]["name"]
        model = next((m for m in cat["models"] if m["name"] == name), None)
        if model is None:
            raise ValueError(f"Model '{name}' unknown. Available: {[m['name'] for m in usable]}")
        if not model["usable"]:
            raise ValueError(model["reason"])
        loras = []
        for item in a.get("loras") or []:
            lname = item.get("name") if isinstance(item, dict) else item
            lora = next((l for l in cat["loras"] if l["name"] == lname), None)
            if lora is None:
                raise ValueError(f"LoRA '{lname}' unbekannt. Vorhanden: {[l['name'] for l in cat['loras']]}")
            if lora.get("base") != model["base"]:
                raise ValueError(f"LoRA '{lname}' is for {lora.get('base_name')}, the model is "
                                 f"{model['base_name']}: they do not fit together.")
            strength = float(item.get("strength", 0.8)) if isinstance(item, dict) else 0.8
            loras.append({"name": lname, "strength": max(-2.0, min(2.0, strength))})
        sizes = SIZES[model["base"]]
        sheet = bool(a.get("sheet"))
        default = max(sizes, key=lambda s: s[0] / s[1]) if sheet else sizes[0]  # a sheet needs a wide picture
        width, height = int(a.get("width") or default[0]), int(a.get("height") or default[1])
        if not (256 <= width <= 2048 and 256 <= height <= 2048) or width % 8 or height % 8:
            raise ValueError("width/height: 256..2048 and divisible by 8")
        quality = a.get("quality") or "normal"
        if quality not in ("draft", "normal", "high"):
            raise ValueError("quality: draft, normal, high")
        seed = int(a.get("seed") or 0) or random.randint(1, 2 ** 31 - 1)
        preset = model["preset"]
        steps = int(a.get("steps") or preset["steps"][quality])
        if not 1 <= steps <= 100:
            raise ValueError("steps: 1..100")
        cfg_scale = float(a.get("cfg") or preset["cfg"])
        sampler = a.get("sampler") or preset["sampler"]
        scheduler = a.get("scheduler") or preset["scheduler"]
        if sampler not in SAMPLERS:
            raise ValueError(f"sampler: {list(SAMPLERS)}")
        if scheduler not in SCHEDULERS:
            raise ValueError(f"scheduler: {list(SCHEDULERS)}")
        clip_skip = int(a.get("clip_skip") or preset["clip_skip"])
        if model["base"] in ("flux2", "flux"):
            clip_skip = 1  # FLUX: no CLIP layers to skip
        if not 1 <= clip_skip <= 4:
            raise ValueError("clip_skip: 1..4 (1 = aus)")
        embeddings, front, neg_front = [], [], []
        for item in a.get("embeddings") or []:
            ename = item.get("name") if isinstance(item, dict) else item
            emb = next((e for e in cat["embeddings"] if e["name"] == ename), None)
            if emb is None:
                raise ValueError(f"Embedding '{ename}' unbekannt. Vorhanden: {[e['name'] for e in cat['embeddings']]}")
            if emb.get("base") != model["base"]:
                raise ValueError(f"Embedding '{ename}' is for {emb.get('base_name')}, the model is "
                                 f"{model['base_name']}: they do not fit together.")
            if emb.get("error"):
                raise ValueError(f"Embedding '{ename}' is not readable: {emb['error']}")
            strength = float(item.get("strength", 1.0)) if isinstance(item, dict) else 1.0
            strength = max(0.1, min(2.0, strength))
            target = (item.get("target") if isinstance(item, dict) else None) or "prompt"
            if target not in ("prompt", "negative"):
                raise ValueError("embedding target: prompt or negative")
            token = emb["token"] if abs(strength - 1.0) < 1e-3 else f"({emb['token']}:{strength:.2f})"
            (front if target == "prompt" else neg_front).append(token)
            embeddings.append({"name": ename, "strength": round(strength, 2), "target": target})
        negative = (a.get("negative") or "").strip()[:1000]
        return {"prompt": prompt[:2000], "negative": negative,
                "model": model["name"], "base": model["base"], "loras": loras, "embeddings": embeddings,
                "width": width, "height": height, "seed": seed, "steps": steps, "quality": quality,
                "cfg": round(cfg_scale, 2), "sampler": sampler, "scheduler": scheduler, "clip_skip": clip_skip,
                "preset": preset["kind"],
                "_loader": model.get("loader", "checkpoint"), "_text_encoder": model.get("text_encoder"),
                "_vae": model.get("vae"), "_clip_l": model.get("clip_l"), "_format": model.get("format"),
                "sheet": sheet,
                "_prompt_text": ", ".join(front + [prompt[:2000]] + ([SHEET_PROMPT] if sheet else [])),
                "_negative_text": ", ".join(neg_front + ([negative] if negative else []))}

    @staticmethod
    def _workflow_flux2(p, prefix):
        """FLUX.2 klein (ComfyUI's own template): model, Qwen3 text encoder and VAE are separate files, the
        Flux2Scheduler sets the noise schedule from steps and size, CFGGuider with cfg 1 for the distilled model."""
        wf = {
            "unet": {"class_type": "UNETLoader", "inputs": {"unet_name": p["model"], "weight_dtype": "default"}},
            "te": {"class_type": "CLIPLoader", "inputs": {"clip_name": p["_text_encoder"], "type": "flux2",
                                                          "device": "default"}},
            "vae": {"class_type": "VAELoader", "inputs": {"vae_name": p["_vae"]}},
        }
        model, clip = ["unet", 0], ["te", 0]
        for i, lora in enumerate(p["loras"]):
            wf[f"lora{i}"] = {"class_type": "LoraLoaderModelOnly", "inputs": {
                "model": model, "lora_name": lora["name"], "strength_model": lora["strength"]}}
            model = [f"lora{i}", 0]
        wf.update({
            "pos": {"class_type": "CLIPTextEncode", "inputs": {"clip": clip, "text": p.get("_prompt_text", p["prompt"])}},
            "neg": {"class_type": "CLIPTextEncode",
                    "inputs": {"clip": clip, "text": p.get("_negative_text", p["negative"])}},
            "latent": {"class_type": "EmptyFlux2LatentImage",
                       "inputs": {"width": p["width"], "height": p["height"], "batch_size": 1}},
            "sched": {"class_type": "Flux2Scheduler",
                      "inputs": {"steps": p["steps"], "width": p["width"], "height": p["height"]}},
            "sampler": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": p.get("sampler", "euler")}},
            "guider": {"class_type": "CFGGuider", "inputs": {"model": model, "positive": ["pos", 0],
                                                             "negative": ["neg", 0], "cfg": p["cfg"]}},
            "noise": {"class_type": "RandomNoise", "inputs": {"noise_seed": p["seed"]}},
            "sample": {"class_type": "SamplerCustomAdvanced", "inputs": {
                "noise": ["noise", 0], "guider": ["guider", 0], "sampler": ["sampler", 0], "sigmas": ["sched", 0],
                "latent_image": ["latent", 0]}},
            "decode": {"class_type": "VAEDecode", "inputs": {"samples": ["sample", 0], "vae": ["vae", 0]}},
            "save": {"class_type": "SaveImage", "inputs": {"images": ["decode", 0], "filename_prefix": prefix}},
        })
        return wf

    @staticmethod
    def _workflow_flux1(p, prefix):
        """FLUX.1 (ComfyUI's own template): model (.safetensors or .gguf through ComfyUI-GGUF), T5-XXL + CLIP-L
        through the DualCLIPLoader, its VAE. [dev] is guidance-distilled: the cfg value goes to FluxGuidance and the
        sampler runs with cfg 1, so the negative prompt has no effect."""
        if p.get("_format") == "gguf":
            loader = {"class_type": "UnetLoaderGGUF", "inputs": {"unet_name": p["model"]}}
        else:
            loader = {"class_type": "UNETLoader", "inputs": {"unet_name": p["model"], "weight_dtype": "default"}}
        wf = {
            "unet": loader,
            "te": {"class_type": "DualCLIPLoader", "inputs": {"clip_name1": p["_text_encoder"],
                                                              "clip_name2": p["_clip_l"], "type": "flux"}},
            "vae": {"class_type": "VAELoader", "inputs": {"vae_name": p["_vae"]}},
        }
        model, clip = ["unet", 0], ["te", 0]
        for i, lora in enumerate(p["loras"]):
            wf[f"lora{i}"] = {"class_type": "LoraLoader", "inputs": {
                "model": model, "clip": clip, "lora_name": lora["name"],
                "strength_model": lora["strength"], "strength_clip": lora["strength"]}}
            model, clip = [f"lora{i}", 0], [f"lora{i}", 1]
        wf.update({
            "pos": {"class_type": "CLIPTextEncode", "inputs": {"clip": clip, "text": p.get("_prompt_text", p["prompt"])}},
            "guide": {"class_type": "FluxGuidance", "inputs": {"conditioning": ["pos", 0], "guidance": p["cfg"]}},
            "neg": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["pos", 0]}},
            "latent": {"class_type": "EmptySD3LatentImage",
                       "inputs": {"width": p["width"], "height": p["height"], "batch_size": 1}},
            "sample": {"class_type": "KSampler", "inputs": {
                "model": model, "positive": ["guide", 0], "negative": ["neg", 0], "latent_image": ["latent", 0],
                "seed": p["seed"], "steps": p["steps"], "cfg": 1.0, "sampler_name": p.get("sampler", "euler"),
                "scheduler": p.get("scheduler", "simple"), "denoise": 1.0}},
            "decode": {"class_type": "VAEDecode", "inputs": {"samples": ["sample", 0], "vae": ["vae", 0]}},
            "save": {"class_type": "SaveImage", "inputs": {"images": ["decode", 0], "filename_prefix": prefix}},
        })
        return wf

    @staticmethod
    def _workflow(p, prefix):
        if p.get("_loader") == "unet":
            if p.get("base") == "flux":
                return ImageStudio._workflow_flux1(p, prefix)
            return ImageStudio._workflow_flux2(p, prefix)
        wf = {"ckpt": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": p["model"]}}}
        model, clip = ["ckpt", 0], ["ckpt", 1]
        for i, lora in enumerate(p["loras"]):
            wf[f"lora{i}"] = {"class_type": "LoraLoader", "inputs": {
                "model": model, "clip": clip, "lora_name": lora["name"],
                "strength_model": lora["strength"], "strength_clip": lora["strength"]}}
            model, clip = [f"lora{i}", 0], [f"lora{i}", 1]
        if p.get("clip_skip", 1) > 1:
            wf["clipskip"] = {"class_type": "CLIPSetLastLayer",
                              "inputs": {"clip": clip, "stop_at_clip_layer": -p["clip_skip"]}}
            clip = ["clipskip", 0]
        wf.update({
            "pos": {"class_type": "CLIPTextEncode", "inputs": {"clip": clip, "text": p.get("_prompt_text", p["prompt"])}},
            "neg": {"class_type": "CLIPTextEncode",
                    "inputs": {"clip": clip, "text": p.get("_negative_text", p["negative"])}},
            "latent": {"class_type": "EmptyLatentImage",
                       "inputs": {"width": p["width"], "height": p["height"], "batch_size": 1}},
            "sample": {"class_type": "KSampler", "inputs": {
                "model": model, "positive": ["pos", 0], "negative": ["neg", 0], "latent_image": ["latent", 0],
                "seed": p["seed"], "steps": p["steps"], "cfg": p["cfg"],
                "sampler_name": p.get("sampler", "dpmpp_2m"), "scheduler": p.get("scheduler", "karras"),
                "denoise": 1.0}},
            "decode": {"class_type": "VAEDecode", "inputs": {"samples": ["sample", 0], "vae": ["ckpt", 2]}},
            "save": {"class_type": "SaveImage", "inputs": {"images": ["decode", 0], "filename_prefix": prefix}},
        })
        return wf

    def generate(self, a, reference_comment=None):
        """Start one picture as a job. Returns the job (result: the stored image entry)."""
        params = self._check(a)
        project = self.app.project

        def worker(job):
            def update(p, m):
                self.app.jobs.update(job, p, m)

            update(0.01, "Waiting for the GPU" if backends._gpu_lock.locked() else "Starting")
            with backends._gpu_lock:
                self._busy = True
                try:
                    return self._run(job, update, params, project, reference_comment)
                finally:
                    self._busy = False
                    self._last_used = time.time()

        label = f"Picture: {params['prompt'][:50]}"
        job = self.app.jobs.submit("image_generate", label, worker=worker)
        return job, {k: v for k, v in params.items() if not k.startswith("_")}

    def _run(self, job, update, p, project, reference_comment):
        free = free_ram_gb()
        warm = self._alive() and self._ready()  # its models are already in memory: the guard below watches the run
        if not warm and free is not None and free < MIN_FREE_RAM_GB + 1:
            raise RuntimeError(f"RAM low ({free:.1f} GB free): picture not started so the PC stays usable.")
        try:
            self._start(job, update)
        except BackendError as error:
            if job.cancel_event.is_set():
                from .jobs import JobCancelled
                raise JobCancelled() from None
            raise RuntimeError(str(error)) from None
        started = time.time()
        prefix = f"chisel/{project.name[:40]}_{int(started)}"
        self._step = None
        try:
            queued = self._http("/prompt", {"prompt": self._workflow(p, prefix)}, timeout=30)
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"ComfyUI lehnt den Auftrag ab: {error.read()[:400].decode('utf-8', 'replace')}") from None
        prompt_id = queued.get("prompt_id")
        if not prompt_id or queued.get("node_errors"):
            raise RuntimeError(f"ComfyUI lehnt den Auftrag ab: {queued.get('node_errors') or queued}")
        lowest = None
        misses = 0
        while True:
            if job.cancel_event.is_set():
                self._interrupt(prompt_id)
                from .jobs import JobCancelled
                raise JobCancelled()
            proc = self._proc
            if proc is not None and proc.poll() is not None:
                raise RuntimeError(f"ComfyUI quit (code {proc.returncode}): {self._last_error()}")
            if proc is None:  # a ComfyUI from before: it answers slowly while it loads a model
                misses = 0 if self._ready(timeout=5) else misses + 1
                if misses >= 6:
                    raise RuntimeError("ComfyUI no longer answers")
            free = free_ram_gb()
            if free is not None:
                lowest = free if lowest is None else min(lowest, free)
                if free < MIN_FREE_RAM_GB:
                    self._interrupt(prompt_id)
                    self.stop()
                    raise RuntimeError(f"RAM low ({free:.1f} GB free < {MIN_FREE_RAM_GB} GB): ComfyUI stopped "
                                       "so the PC stays usable.")
            try:
                done = self._http(f"/history/{prompt_id}", timeout=5).get(prompt_id)
            except (OSError, ValueError, urllib.error.URLError):
                done = None
            if done:
                break
            ram = f" · RAM free {free:.1f} GB" if free is not None else ""
            if self._step:
                step, total = self._step
                update(0.15 + 0.8 * step / max(1, total), f"Step {step}/{total}{ram}")
            else:
                update(0.08, f"Loading model {p['model']}{ram}")
            time.sleep(0.5)
        status = done.get("status") or {}
        if status.get("status_str") == "error":
            msgs = [m for m in status.get("messages", []) if m and m[0] == "execution_error"]
            detail = msgs[0][1].get("exception_message", "") if msgs else ""
            raise RuntimeError(f"ComfyUI error: {detail[:300]}")
        images = [img for out in (done.get("outputs") or {}).values() for img in out.get("images", [])]
        if not images:
            raise RuntimeError("ComfyUI returned no picture")
        img = images[0]
        raw = self._http(f"/view?filename={urllib.request.quote(img['filename'])}&subfolder="
                         f"{urllib.request.quote(img.get('subfolder', ''))}&type={img.get('type', 'output')}",
                         timeout=60, raw=True)
        entry = self._store(project, raw, p, round(time.time() - started, 1), lowest)
        if reference_comment:
            from . import references
            ref = references.add(self.app, raw, reference_comment, author="agent")
            entry = self._mark(project, entry["id"], reference=ref["id"])
        self.app.events.publish("images", {"added": entry["id"]})
        return dict(entry, path=str(self._dir(project) / f"{entry['id']}.png"),
                    next=f"asset_generate with image_id '{entry['id']}' turns it into a 3D model.")

    def _interrupt(self, prompt_id):
        try:
            self._http("/queue", {"delete": [prompt_id]}, timeout=5)
            self._http("/interrupt", {}, timeout=5)
        except (OSError, ValueError, urllib.error.URLError):
            pass

    def _store(self, project, raw, p, seconds, lowest_ram):
        with self._lock:
            items = self._index(project)
            # a deleted number is never given again: an agent or an open viewer may still mean the old picture
            n = self._highest(project, items) + 1
            image_id = f"i{n:04d}"
            (self._dir(project) / "last_id.txt").write_text(str(n), encoding="utf-8")
            (self._dir(project) / f"{image_id}.png").write_bytes(raw)
            entry = {k: v for k, v in p.items() if not k.startswith("_")}
            entry.update(id=image_id, seconds=seconds, created=time.strftime("%Y-%m-%dT%H:%M:%S"))
            if lowest_ram is not None:
                entry["lowest_free_ram_gb"] = round(lowest_ram, 1)
            items.append(entry)
            (self._dir(project) / "images.json").write_text(json.dumps(items, indent=1, ensure_ascii=False),
                                                             encoding="utf-8")
        return entry

    def _mark(self, project, image_id, **fields):
        with self._lock:
            items = self._index(project)
            for item in items:
                if item["id"] == image_id:
                    item.update(fields)
                    entry = item
            (self._dir(project) / "images.json").write_text(json.dumps(items, indent=1, ensure_ascii=False),
                                                             encoding="utf-8")
        return entry

    def as_reference(self, image_id, comment, view=None):
        from . import references

        path = self.image_file(image_id)
        if path is None:
            raise ValueError(f"Picture {image_id} not found")
        ref = references.add(self.app, path.read_bytes(), comment, view)
        self._mark(self.app.project, image_id, reference=ref["id"])
        self.app.events.publish("images", {"reference": image_id})
        return ref
