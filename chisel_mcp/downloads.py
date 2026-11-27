# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Download the tested, freely licensed image models straight from their original source (Hugging Face).

Chisel ships no model files. The person picks a model in the viewer ('Bild' tab -> 'Modelle laden'), sees source,
license, size and target folder, and starts the download by accepting the license. Agents can see what is missing
(image_models -> downloads) but cannot start a download: like binding a model, that stays with the person.

Every file is pinned to a fixed revision and checked against its SHA-256 after the download. Partial files
(*.part) are resumed. Files land in the model folders of the bound ComfyUI (on a Windows drive).
"""

import hashlib
import os
import re
import shutil
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

HF = "https://huggingface.co"
CHUNK = 8 * 1024 * 1024
MARGIN = 1024 ** 3  # keep 1 GB free on the target drive


def _hf(repo, rev, path):
    return f"{HF}/{repo}/resolve/{rev}/{path}"


# Only models whose license allows anyone to download and use them, from a source that needs no login.
CATALOG = [
    {
        "id": "flux2-klein-4b",
        "title": "FLUX.2 [klein] 4B",
        "what": "Image model: the best pictures for 3D (view and part counts as asked), 4 steps",
        "license": "Apache-2.0",
        "license_url": "https://www.apache.org/licenses/LICENSE-2.0",
        "commercial": True,
        "source": f"{HF}/black-forest-labs/FLUX.2-klein-4b-fp8",
        "files": [
            {"kind": "diffusion_models", "name": "flux-2-klein-4b-fp8.safetensors", "size": 4070624520,
             "sha256": "97ed34fe0567e436200f2faee3939b88f2b5d99f8af2a4dc16532c4245c0ccb6",
             "url": _hf("black-forest-labs/FLUX.2-klein-4b-fp8", "5b4408e59397a4a37ccb46afe426d8ed86379441",
                        "flux-2-klein-4b-fp8.safetensors")},
            {"kind": "text_encoders", "name": "qwen_3_4b.safetensors", "size": 8044982048,
             "sha256": "6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a",
             "url": _hf("Comfy-Org/Flux-2-Klein-4B", "5b3abca5c0dc1ecd4eaf3340868d09063fc1c965",
                        "split_files/text_encoders/qwen_3_4b.safetensors")},
            {"kind": "vae", "name": "flux2-vae.safetensors", "size": 336211292,
             "sha256": "868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3",
             "url": _hf("Comfy-Org/Flux-2-Klein-4B", "5b3abca5c0dc1ecd4eaf3340868d09063fc1c965",
                        "split_files/vae/flux2-vae.safetensors")},
        ],
    },
    {
        "id": "birefnet",
        "title": "BiRefNet",
        "what": "Cut-out: removes the background before TRELLIS turns a picture into 3D",
        "license": "MIT",
        "license_url": "https://opensource.org/license/mit",
        "commercial": True,
        "source": f"{HF}/Comfy-Org/BiRefNet",
        "files": [
            {"kind": "background_removal", "name": "birefnet.safetensors", "size": 444473596,
             "sha256": "9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154",
             "url": _hf("Comfy-Org/BiRefNet", "884af709e9b795d89dafbf97f29c8d6a2386f5c6",
                        "background_removal/birefnet.safetensors")},
        ],
    },
    {
        "id": "sdxl-base",
        "title": "Stable Diffusion XL 1.0 Base",
        "what": "Image model: base for SDXL LoRAs (styles, view sheets); 25 steps",
        "license": "CreativeML Open RAIL++-M",
        "license_url": f"{HF}/stabilityai/stable-diffusion-xl-base-1.0/blob/main/LICENSE.md",
        "commercial": True,
        "restrictions": "Use is allowed, also commercially, but with prohibitions (license attachment A, e.g. "
                        "deception, harming people). The restrictions also apply to pictures you pass on.",
        "source": f"{HF}/stabilityai/stable-diffusion-xl-base-1.0",
        "files": [
            {"kind": "checkpoints", "name": "sd_xl_base_1.0.safetensors", "size": 6938078334,
             "sha256": "31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b",
             "url": _hf("stabilityai/stable-diffusion-xl-base-1.0", "462165984030d82259a11f4367a4eed129e94a7b",
                        "sd_xl_base_1.0.safetensors")},
        ],
    },
]
BY_ID = {m["id"]: m for m in CATALOG}


def _windows_dir(path):
    """A model folder as Windows sees it: WSL /mnt/d/x -> D:\\x; Windows paths stay; folders inside the WSL
    file system are skipped (slow and hidden for most people)."""
    text = str(path or "")
    m = re.match(r"^/mnt/([a-z])(/.*)?$", text)
    if m:
        return Path(f"{m.group(1).upper()}:/" + (m.group(2) or "/").lstrip("/"))
    if re.match(r"^[A-Za-z]:[\\/]", text):
        return Path(text)
    return None


class Downloads:
    def __init__(self, app):
        self.app = app
        self._lock = threading.Lock()
        self._job = None

    # ------------------------------------------------------------ where files go
    def _folders(self, refresh=True):
        cat = (self.app.images.config().get("catalog") or {})
        if "folders" not in cat and refresh and self.app.images.config().get("comfy_dir"):
            try:
                self.app.images.refresh()  # catalog from before 0.36 had no folder list
            except ValueError:
                pass
            cat = (self.app.images.config().get("catalog") or {})
        return cat.get("folders") or {}

    def _targets(self, kind, folders):
        dirs = [d for d in (_windows_dir(p) for p in folders.get(kind, [])) if d is not None]
        if dirs:
            return dirs
        # ComfyUI knows this kind only inside WSL (its extra_model_paths.yaml leaves it out): use the same kind's
        # folder next to the other model folders on the Windows drive, e.g. D:\ComfyUI\models\background_removal
        for other in ("checkpoints", "diffusion_models", "text_encoders", "vae", "loras"):
            for d in (_windows_dir(p) for p in folders.get(other, [])):
                if d is not None and d.name.lower() == other:
                    return [d.parent / kind]
        return []

    def _target(self, kind, folders):
        dirs = self._targets(kind, folders)
        if not dirs:
            return None
        drive_first = [d for d in dirs if not str(d).lower().startswith(str(Path.home()).lower())]
        return (drive_first or dirs)[0]

    def _file_state(self, f, folders):
        for d in self._targets(f["kind"], folders):
            p = d / f["name"]
            try:
                if p.is_file() and p.stat().st_size == f["size"]:
                    return "present", p
            except OSError:
                continue
        target = self._target(f["kind"], folders)
        part = (target / (f["name"] + ".part")) if target else None
        if part is not None and part.is_file():
            return "partial", part
        return "missing", target / f["name"] if target else None

    # ------------------------------------------------------------ listing
    def listing(self, refresh=True):
        bound = bool(self.app.images.config().get("comfy_dir"))
        folders = self._folders(refresh) if bound else {}
        items = []
        for m in CATALOG:
            files, missing_bytes, states = [], 0, []
            for f in m["files"]:
                state, path = self._file_state(f, folders) if bound else ("unknown", None)
                done = path.stat().st_size if state == "partial" else 0
                if state != "present":
                    missing_bytes += f["size"] - done
                states.append(state)
                files.append({"name": f["name"], "kind": f["kind"], "size_gb": round(f["size"] / 1e9, 2),
                              "state": state, "path": str(path) if path else None,
                              "partial_gb": round(done / 1e9, 2) if done else None})
            status = ("present" if all(s == "present" for s in states) else
                      "unknown" if not bound else
                      "no_folder" if any(f["path"] is None for f in files) else "missing")
            items.append({k: m[k] for k in ("id", "title", "what", "license", "license_url", "commercial",
                                            "source") if k in m}
                         | {"restrictions": m.get("restrictions"), "status": status, "files": files,
                            "size_gb": round(sum(f["size"] for f in m["files"]) / 1e9, 2),
                            "missing_gb": round(missing_bytes / 1e9, 2)})
        running = self._job if self._job and self._job.status in ("queued", "running") else None
        return {"bound": bound, "models": items, "running_job": running.id if running else None,
                "hint": None if bound else "Connect (or set up) ComfyUI first: the files go into its model "
                                           "folders."}

    def summary(self):
        """Short read-only view for agents (image_models)."""
        try:
            data = self.listing(refresh=False)
        except Exception:  # never break image_models over this
            return None
        return [{"id": m["id"], "title": m["title"], "status": m["status"], "license": m["license"],
                 "missing_gb": m["missing_gb"]} for m in data["models"]] + [
            {"note": "Only the person can start a download (viewer: Image -> Load models)."}]

    # ------------------------------------------------------------ download
    def start(self, model_id, accept_license):
        model = BY_ID.get(model_id)
        if model is None:
            raise ValueError(f"Unknown model: {model_id}")
        if accept_license is not True:
            raise ValueError(f"Please accept the license ({model['license']}) first.")
        if not self.app.images.config().get("comfy_dir"):
            raise ValueError("Connect ComfyUI first: the files go into its model folders.")
        with self._lock:
            if self._job and self._job.status in ("queued", "running"):
                raise ValueError("A download is already running. Please wait or cancel it.")
            folders = self._folders()
            plan = []
            for f in model["files"]:
                state, path = self._file_state(f, folders)
                if state == "present":
                    continue
                if path is None:
                    raise ValueError(f"No model folder for '{f['kind']}' found on a Windows drive. "
                                     "Add one to ComfyUI's extra_model_paths.yaml or use chisel_setup.")
                final = path.with_name(f["name"]) if state == "partial" else path
                plan.append((f, final))
            if not plan:
                return None, self.listing(refresh=False)
            need = {}
            for f, final in plan:
                part = final.with_name(final.name + ".part")
                have = part.stat().st_size if part.is_file() else 0
                need[final.anchor] = need.get(final.anchor, 0) + f["size"] - have
            for anchor, nbytes in need.items():
                final_dir = next(fin.parent for _, fin in plan if fin.anchor == anchor)
                final_dir.mkdir(parents=True, exist_ok=True)
                free = shutil.disk_usage(final_dir).free
                if free < nbytes + MARGIN:
                    raise ValueError(f"Not enough space on {anchor}: {nbytes / 1e9:.1f} GB needed (+1 GB reserve), "
                                     f"{free / 1e9:.1f} GB free.")
            accepted = time.strftime("%Y-%m-%dT%H:%M:%S")

            def worker(job):
                total = sum(f["size"] for f, _ in plan)
                done_before = 0
                for f, final in plan:
                    self._fetch(job, f, final, done_before, total)
                    done_before += f["size"]
                self._log(model, plan, accepted)
                note = None
                if self.app.images._busy:
                    note = "A picture is being made: afterwards click 'Reload' in the Image tab."
                else:
                    try:
                        self.app.images.refresh()
                    except ValueError as error:
                        note = f"Reload failed: {error}"
                self.app.events.publish("downloads", {"done": model["id"]})
                return {"model": model["id"], "files": [str(fin) for _, fin in plan], "verified": "sha256",
                        "note": note}

            self._job = self.app.jobs.submit("model_download", f"Download: {model['title']}", worker=worker)
            return self._job, None

    def _fetch(self, job, f, final, done_before, total):
        part = final.with_name(final.name + ".part")
        digest = hashlib.sha256()
        have = part.stat().st_size if part.is_file() else 0
        if have > f["size"]:
            part.unlink()
            have = 0
        if have:  # resume: the hash must cover the bytes already on disk
            self.app.jobs.update(job, (done_before + have) / total * 0.98, f"Checking partial download {f['name']}")
            with open(part, "rb") as fh:
                for block in iter(lambda: fh.read(CHUNK), b""):
                    job.check_cancel()
                    digest.update(block)
        if have < f["size"]:
            req = urllib.request.Request(f["url"], headers={"User-Agent": "Chisel-Blender-addon"})
            if have:
                req.add_header("Range", f"bytes={have}-")
            try:
                res = urllib.request.urlopen(req, timeout=60)
            except urllib.error.HTTPError as error:
                raise RuntimeError(f"Download {f['name']}: HTTP {error.code}") from None
            except OSError as error:
                raise RuntimeError(f"Download {f['name']}: no connection ({error})") from None
            with res:
                if have and res.status != 206:  # server ignored the range: start over
                    have, digest = 0, hashlib.sha256()
                started, got = time.time(), 0
                with open(part, "ab" if have else "wb") as out:
                    while True:
                        job.check_cancel()
                        block = res.read(CHUNK)
                        if not block:
                            break
                        out.write(block)
                        digest.update(block)
                        got += len(block)
                        now = have + got
                        speed = got / max(time.time() - started, 0.1)
                        left = (f["size"] - now) / speed if speed else 0
                        self.app.jobs.update(job, (done_before + now) / total * 0.98,
                                             f"{f['name']}: {now / 1e9:.2f} / {f['size'] / 1e9:.2f} GB · "
                                             f"{speed / 1e6:.0f} MB/s · {int(left // 60)}:{int(left % 60):02d} left")
        size = part.stat().st_size
        if size != f["size"] or digest.hexdigest() != f["sha256"]:
            part.unlink(missing_ok=True)
            raise RuntimeError(f"{f['name']}: checksum or size does not match (file discarded). "
                               "Please load it again.")
        os.replace(part, final)

    def _log(self, model, plan, accepted):
        """Keep a record of which license the person accepted for which file (in Chisel's backends folder)."""
        try:
            log = self.app.backends_dir() / "downloads.log"
            log.parent.mkdir(parents=True, exist_ok=True)
            with open(log, "a", encoding="utf-8") as fh:
                for f, final in plan:
                    fh.write(f"{accepted}\t{model['id']}\t{model['license']}\t{f['sha256']}\t{final}\n")
        except OSError:
            pass

    def cancel(self):
        if self._job and self._job.status in ("queued", "running"):
            self.app.jobs.cancel(self._job.id)
            return {"cancelling": self._job.id}
        return {"cancelling": None}


def open_setup(windows=False):
    """Open the setup script in its own console window, where the person sees the plan and confirms it.
    Only for the person's click in the viewer; agents have no route to this."""
    import subprocess

    script = Path(__file__).parent / "setup" / "chisel_setup.cmd"
    if os.name != "nt":
        raise ValueError("The setup is for Windows only (on Linux: bash setup/chisel_setup.sh).")
    args = ["cmd.exe", "/c", "start", "Chisel-Einrichtung", "cmd.exe", "/k", str(script)]
    if windows:
        args.append("--windows")
    subprocess.Popen(args, creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
    return {"opened": str(script), "windows": windows}
