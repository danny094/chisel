# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""3D generator backends: local command-line models and cloud APIs behind one tool.

Local backend = folder with backend.json (see backends/README.md). Each one runs as its own
process, so every model can keep its own Python/PyTorch/CUDA environment.
Cloud backends (Meshy, Tripo) are enabled when an API key is configured.
License/region rules are enforced here, not by the agent.
"""

import base64
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

MODEL_EXTS = (".glb", ".gltf", ".obj", ".fbx", ".stl", ".ply")
# Models whose code carries a license that excludes regions, whatever their project page says. TripoSG (VAST)
# ships a transformer derived from Tencent HunyuanDiT and FlashVDM code under Tencent Hunyuan licenses, which do
# not apply in the EU, the UK and South Korea. It works fine elsewhere.
KNOWN_REGION_LIMITS = {"triposg": ["EU", "UK", "KR"], "hunyuan3d": ["EU", "UK", "KR"]}
_gpu_lock = threading.Lock()  # one local model in VRAM at a time
before_gpu = []  # callables that free the GPU before a 3D generator starts (e.g. the image studio's ComfyUI)


class BackendError(Exception):
    pass


def _http(method, url, key, body=None, timeout=60, headers=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.loads(res.read() or b"{}")
    except urllib.error.HTTPError as error:
        detail = error.read()[:300].decode("utf-8", "replace")
        raise BackendError(f"{url} answered HTTP {error.code}: {detail}") from None
    except urllib.error.URLError as error:
        raise BackendError(f"{url} not reachable: {error.reason}") from None


def _download(url, target, timeout=300):
    req = urllib.request.Request(url, headers={"User-Agent": "chisel-blender"})
    with urllib.request.urlopen(req, timeout=timeout) as res, open(target, "wb") as fh:
        shutil.copyfileobj(res, fh)
    return target


def free_ram_gb():
    """Free physical memory of the host in GB (None if unknown)."""
    try:
        if os.name == "nt":
            import ctypes

            class MemStatus(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]

            stat = MemStatus()
            stat.dwLength = ctypes.sizeof(MemStatus)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
            return stat.ullAvailPhys / 1024 ** 3
        with open("/proc/meminfo") as fh:
            for line in fh:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) / 1024 ** 2
    except Exception:
        return None
    return None


def _stop(proc, command):
    """Kill the generator; for WSL also the Linux process (killing wsl.exe alone leaves it running)."""
    try:
        proc.kill()
    except OSError:
        pass
    if command and Path(command[0]).name.lower() == "wsl.exe":
        script = next((c for c in command if c.endswith(".py")), None)
        if script:
            subprocess.run(["wsl.exe", "-e", "pkill", "-f", Path(script).name], capture_output=True, timeout=20)


def wsl_path(path):
    """Windows path (C:/Users/x) -> WSL path (/mnt/c/Users/x) for commands that run inside WSL."""
    text = str(path or "").replace("\\", "/")
    if len(text) > 1 and text[1] == ":":
        return f"/mnt/{text[0].lower()}{text[2:]}"
    return text


class Backend:
    kind = "local"

    def __init__(self, spec):
        self.spec = spec
        self.id = spec["id"]

    def info(self):
        keys = ("id", "name", "inputs", "outputs", "vram_gb", "typical_seconds", "license", "notes", "views")
        return {k: self.spec.get(k) for k in keys if self.spec.get(k) is not None} | {"kind": self.kind}

    def unavailable(self):
        return None

    def run(self, job, update, prompt, image, out_dir, seed, quality="normal"):
        raise NotImplementedError


class CommandBackend(Backend):
    """Runs a configured command line; placeholders {prompt} {image} {out_dir} {seed} {backend_dir} {python}."""

    def unavailable(self):
        exe = (self.spec.get("command") or [None])[0]
        if not exe:
            return "backend.json has no command"
        exe = exe.replace("{backend_dir}", str(self.spec["_dir"])).replace("{python}", sys.executable)
        if not (Path(exe).is_file() or shutil.which(exe)):
            return f"program not found: {exe}"
        return None

    def run(self, job, update, prompt, image, out_dir, seed, quality="normal"):
        values = {"prompt": prompt or "", "image": str(image or ""), "out_dir": str(out_dir), "seed": str(seed),
                  "backend_dir": str(self.spec["_dir"]), "python": sys.executable}
        values.update({f"{k}_wsl": wsl_path(values[k]) for k in ("image", "out_dir", "backend_dir")})
        command = [part.format(**values) for part in self.spec["command"]]
        extra = list(getattr(job, "extra_images", None) or [])
        views = self.spec.get("views") or {}
        if extra or getattr(job, "sheet", False):
            if not views:
                raise BackendError(f"{self.id} takes only one picture, no extra views or view sheets")
            if extra:  # more views go right behind the first image argument
                at = next(i for i, part in enumerate(self.spec["command"]) if "{image" in part) + 1
                wsl = "{image_wsl}" in self.spec["command"][at - 1]
                command[at:at] = [wsl_path(p) if wsl else str(p) for p in extra]
            if getattr(job, "sheet", False):
                command.append(views.get("sheet_arg", "--sheet"))
        command += [str(a) for a in (self.spec.get("quality") or {}).get(quality, [])]
        if not getattr(job, "want_colors", True) and self.spec.get("no_colors_arg"):
            command.append(self.spec["no_colors_arg"])
        timeout = float(self.spec.get("timeout_s", 1800))
        update(0.02, "Waiting for the GPU" if _gpu_lock.locked() else "Starting model")
        with _gpu_lock:
            for free_gpu in before_gpu:
                try:
                    free_gpu()
                except Exception as error:  # a helper that cannot stop must not block the generator
                    print("Chisel: freeing the GPU failed:", error)
            started = time.time()
            proc = subprocess.Popen(command, cwd=self.spec.get("cwd") or self.spec["_dir"], stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
            tail = []

            def read():
                for line in proc.stdout:
                    tail.append(line.rstrip())
                    del tail[:-20]

            reader = threading.Thread(target=read, daemon=True)
            reader.start()
            typical = float(self.spec.get("typical_seconds", 60)) or 60
            min_free = float(self.spec.get("min_free_ram_gb", 2.5))
            lowest = None
            while proc.poll() is None:
                if job.cancel_event.is_set():
                    _stop(proc, command)
                    raise BackendError("cancelled")
                elapsed = time.time() - started
                if elapsed > timeout:
                    _stop(proc, command)
                    raise BackendError(f"timeout after {int(timeout)} s")
                free = free_ram_gb()
                if free is not None:
                    lowest = free if lowest is None else min(lowest, free)
                    if free < min_free:  # protect the PC: stop before Windows starts swapping hard
                        _stop(proc, command)
                        raise BackendError(f"RAM low ({free:.1f} GB free < {min_free} GB): generator stopped so the PC stays usable")
                shown = next((t for t in reversed(tail) if t and "warning" not in t.lower()), "running")
                ram = f" · RAM frei {free:.1f} GB" if free is not None else ""
                update(min(0.9, 0.05 + 0.85 * elapsed / typical), shown[:180] + ram)
                time.sleep(0.5)
            self.last_lowest_free_ram_gb = lowest
            reader.join(timeout=2)
        if proc.returncode != 0:
            raise BackendError(f"exit code {proc.returncode}: {' | '.join(tail[-5:])}")
        found = sorted((p for p in Path(out_dir).rglob("*") if p.suffix.lower() in MODEL_EXTS),
                       key=lambda p: MODEL_EXTS.index(p.suffix.lower()))
        if not found:
            raise BackendError(f"no model file ({', '.join(MODEL_EXTS)}) written to {out_dir}")
        return found[0]


class MeshyBackend(Backend):
    """Meshy cloud API (text-to-3d preview, image-to-3d). Needs MESHY_API_KEY."""
    kind = "cloud"
    BASE = "https://api.meshy.ai/openapi"

    def __init__(self, key):
        super().__init__({"id": "meshy", "name": "Meshy (Cloud)", "inputs": ["text", "image"], "outputs": ["mesh"],
                          "typical_seconds": 90, "license": "Meshy Terms of Service",
                          "notes": "Uses Meshy credits. Text runs the preview stage (untextured)."})
        self.key = key

    def run(self, job, update, prompt, image, out_dir, seed, quality="normal"):
        if image:
            data = base64.b64encode(Path(image).read_bytes()).decode("ascii")
            path, body = "/v1/image-to-3d", {"image_url": f"data:image/png;base64,{data}"}
        else:
            path, body = "/v2/text-to-3d", {"mode": "preview", "prompt": prompt[:600]}
            if seed:
                body["seed"] = int(seed)
        task = _http("POST", self.BASE + path, self.key, body).get("result")
        if not task:
            raise BackendError("Meshy did not return a task id")
        while True:
            if job.cancel_event.is_set():
                raise BackendError("cancelled (the Meshy task keeps running on their side)")
            state = _http("GET", f"{self.BASE}{path}/{task}", self.key)
            status = state.get("status")
            update(0.05 + 0.85 * (state.get("progress") or 0) / 100, f"Meshy: {status}")
            if status == "SUCCEEDED":
                url = (state.get("model_urls") or {}).get("glb")
                if not url:
                    raise BackendError("Meshy finished without a GLB url")
                return _download(url, Path(out_dir) / "model.glb")
            if status in ("FAILED", "CANCELED", "EXPIRED"):
                raise BackendError(f"Meshy {status}: {(state.get('task_error') or {}).get('message', '')}")
            time.sleep(4)


class TripoBackend(Backend):
    """Tripo cloud API (text_to_model, image_to_model). Needs TRIPO_API_KEY."""
    kind = "cloud"
    BASE = "https://api.tripo3d.ai/v2/openapi"

    def __init__(self, key):
        super().__init__({"id": "tripo", "name": "Tripo (Cloud)", "inputs": ["text", "image"], "outputs": ["mesh"],
                          "typical_seconds": 60, "license": "Tripo Terms of Service", "notes": "Uses Tripo credits."})
        self.key = key

    def _upload(self, image):
        boundary = uuid.uuid4().hex
        raw = Path(image).read_bytes()
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"ref.png\"\r\n"
                f"Content-Type: image/png\r\n\r\n").encode() + raw + f"\r\n--{boundary}--\r\n".encode()
        req = urllib.request.Request(self.BASE + "/upload", data=body, method="POST", headers={
            "Authorization": f"Bearer {self.key}", "Content-Type": f"multipart/form-data; boundary={boundary}"})
        try:
            with urllib.request.urlopen(req, timeout=120) as res:
                data = json.loads(res.read())
        except urllib.error.HTTPError as error:
            raise BackendError(f"Tripo upload HTTP {error.code}: {error.read()[:200]!r}") from None
        token = (data.get("data") or {}).get("image_token")
        if not token:
            raise BackendError(f"Tripo upload failed: {data}")
        return token

    def run(self, job, update, prompt, image, out_dir, seed, quality="normal"):
        if image:
            body = {"type": "image_to_model", "file": {"type": "png", "file_token": self._upload(image)}}
        else:
            body = {"type": "text_to_model", "prompt": prompt[:1000]}
        created = _http("POST", self.BASE + "/task", self.key, body)
        task = (created.get("data") or {}).get("task_id")
        if not task:
            raise BackendError(f"Tripo did not return a task id: {created}")
        while True:
            if job.cancel_event.is_set():
                raise BackendError("cancelled (the Tripo task keeps running on their side)")
            data = _http("GET", f"{self.BASE}/task/{task}", self.key).get("data") or {}
            status = data.get("status")
            update(0.05 + 0.85 * (data.get("progress") or 0) / 100, f"Tripo: {status}")
            if status == "success":
                output = data.get("output") or {}
                url = output.get("pbr_model") or output.get("model") or output.get("base_model")
                if not url:
                    raise BackendError("Tripo finished without a model url")
                return _download(url, Path(out_dir) / "model.glb")
            if status in ("failed", "cancelled", "banned", "expired", "unknown"):
                raise BackendError(f"Tripo task {status}")
            time.sleep(4)


class Registry:
    def __init__(self, folders=(), region=None, keys=None):
        self.folders = [Path(f) for f in folders if f]
        self.region = (region or "").upper() or None
        self.keys = keys or {}

    def _local(self):
        found = []
        for folder in self.folders:
            if not folder.is_dir():
                continue
            for spec_file in sorted(folder.glob("*/backend.json")):
                try:
                    spec = json.loads(spec_file.read_text(encoding="utf-8"))
                    spec.setdefault("id", spec_file.parent.name)
                    spec["_dir"] = spec_file.parent
                    found.append(CommandBackend(spec))
                except (OSError, ValueError) as error:
                    print(f"Chisel: skipping {spec_file}: {error}")
        return found

    def all(self):
        backends = self._local()
        meshy = self.keys.get("meshy") or os.environ.get("MESHY_API_KEY")
        tripo = self.keys.get("tripo") or os.environ.get("TRIPO_API_KEY")
        if meshy:
            backends.append(MeshyBackend(meshy))
        if tripo:
            backends.append(TripoBackend(tripo))
        return backends

    def blocked_reason(self, backend):
        excluded = [r.upper() for r in backend.spec.get("regions_excluded", [])]
        # known facts win over a backend.json written before they were known (e.g. TripoSG bound before 0.37)
        excluded += KNOWN_REGION_LIMITS.get(backend.spec.get("id"), [])
        if self.region and self.region in excluded:
            return f"license excludes region {self.region}"
        return None

    def listing(self):
        """What the agent may see: allowed backends only, unavailable ones with the reason."""
        result = []
        for backend in self.all():
            if self.blocked_reason(backend):
                continue
            info = backend.info()
            reason = backend.unavailable()
            info["available"] = reason is None
            if reason:
                info["reason"] = reason
            result.append(info)
        return result

    def get(self, backend_id):
        backend = next((b for b in self.all() if b.id == backend_id), None)
        if backend is None or self.blocked_reason(backend):
            allowed = [b["id"] for b in self.listing() if b["available"]]
            raise BackendError(f"Backend '{backend_id}' is not available. Use one of: {allowed or 'none configured'}")
        reason = backend.unavailable()
        if reason:
            raise BackendError(f"Backend '{backend_id}' cannot run: {reason}")
        return backend
