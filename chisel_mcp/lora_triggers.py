# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Trigger words of LoRAs, so nobody has to look them up.

Four sources, best first:
  own      - typed by the person in the viewer (always wins, also for LoRAs that are on no website)
  civitai  - the creator's official words, looked up on Civitai by the file's SHA-256 (only when the person
             clicks "Trigger words: compare"; only the digest leaves the PC, never the file, no account needed)
  file     - written into the file by its trainer (modelspec.trigger_phrase / ss_activation_text)
  guess    - read from the training captions in the file (model_templates/comfy/trigger_guess.py)
Kept in backends/lora_triggers.json, keyed by file name; digests are cached with the file size.
"""

import json
import time
import urllib.error
import urllib.request
from pathlib import Path

CIVITAI_BY_HASH = "https://civitai.com/api/v1/model-versions/by-hash/{}"
HASH_SCRIPT = Path(__file__).parent / "model_templates" / "comfy" / "comfy_hash.py"
MAX_WORDS = 8


def _clean(words):
    out = []
    for w in words or []:
        w = " ".join(str(w).split()).strip(" ,")[:80]
        if w and w.lower() not in (x.lower() for x in out):
            out.append(w)
    return out[:MAX_WORDS]


class LoraTriggers:
    def __init__(self, studio):
        self.studio = studio

    @property
    def file(self):
        return self.studio.config_file.parent / "lora_triggers.json"

    def load(self):
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def _save(self, data):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.file)

    # ------------------------------------------------------------ catalog
    def annotate(self, loras):
        """Add trigger_words + trigger_source (own / civitai / file / guess / none) and the Civitai link."""
        store = self.load()
        for lora in loras:
            rec = store.get(lora["name"]) or {}
            civ = rec.get("civitai") or {}
            if rec.get("own") is not None:
                words, source = rec["own"], "own"
            elif civ.get("words"):
                words, source = civ["words"], "civitai"
            elif lora.get("trigger"):
                words, source = _clean(str(lora["trigger"]).split(",")), "file"
            elif lora.get("trigger_guess"):
                words, source = lora["trigger_guess"], "guess"
            else:
                words, source = [], "none"
            lora["trigger_words"] = list(words)
            lora["trigger_source"] = source
            if civ.get("url"):
                lora["civitai"] = {k: civ[k] for k in ("url", "model", "version", "base") if civ.get(k)}
            if rec.get("checked_at"):
                lora["civitai_checked"] = "found" if civ.get("url") else "not_found"
        return loras

    def set_own(self, name, words):
        """The person's own words for one LoRA; None / [] with reset=True goes back to the automatic ones."""
        if not isinstance(name, str) or not name:
            raise ValueError("LoRA name missing")
        store = self.load()
        rec = store.setdefault(name, {})
        if words is None:
            rec.pop("own", None)
        else:
            if isinstance(words, str):
                words = words.split(",")
            rec["own"] = _clean(words)
        self._save(store)
        return {"name": name, "own": rec.get("own")}

    # ------------------------------------------------------------ Civitai
    def _digests(self, cfg, loras, store):
        """SHA-256 per LoRA name, computed where the files are (WSL / Windows); cached while the size stays."""
        todo = [l for l in loras if not ((store.get(l["name"]) or {}).get("sha256")
                                         and store[l["name"]].get("size_mb") == l.get("size_mb"))]
        if todo:
            args = [self.studio._p(cfg, HASH_SCRIPT), *[l["path"] for l in todo]]
            rc, out, err = self.studio._exec(cfg, args, timeout=1800)
            if rc != 0:
                raise ValueError(f"Checksums failed: {(err or out)[-300:]}")
            digests = json.loads(out.splitlines()[-1])
            for l in todo:
                d = digests.get(l["path"])
                if isinstance(d, str):
                    store.setdefault(l["name"], {}).update(sha256=d, size_mb=l.get("size_mb"))
        return {l["name"]: (store.get(l["name"]) or {}).get("sha256") for l in loras}

    @staticmethod
    def _ask_civitai(digest):
        req = urllib.request.Request(CIVITAI_BY_HASH.format(digest.upper()),
                                     headers={"User-Agent": "Chisel", "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=20) as res:
                data = json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return {}
            raise
        model = data.get("model") or {}
        mid, vid = data.get("modelId"), data.get("id")
        return {"words": _clean(data.get("trainedWords")), "model": str(model.get("name") or "")[:120],
                "version": str(data.get("name") or "")[:80], "base": str(data.get("baseModel") or "")[:40],
                "url": f"https://civitai.com/models/{mid}?modelVersionId={vid}" if mid and vid else None}

    def compare(self, names=None):
        """Look up every (or the named) LoRA on Civitai by its checksum. Called only from the person's click."""
        cfg = self.studio.config()
        loras = [l for l in (cfg.get("catalog") or {}).get("loras", []) if l.get("path")
                 and (not names or l["name"] in names)]
        if not loras:
            raise ValueError("No LoRAs to compare. Read the models in again first.")
        store = self.load()
        digests = self._digests(cfg, loras, store)
        self._save(store)  # the checksums are worth keeping even if Civitai does not answer
        found, missing, failed = [], [], []
        for l in loras:
            digest = digests.get(l["name"])
            if not digest:
                failed.append({"name": l["name"], "error": "no checksum"})
                continue
            try:
                civ = self._ask_civitai(digest)
            except (OSError, ValueError) as error:
                failed.append({"name": l["name"], "error": str(error)[:160]})
                continue
            rec = store.setdefault(l["name"], {})
            rec["civitai"] = civ
            rec["checked_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            (found if civ.get("url") else missing).append(
                {"name": l["name"], "words": civ.get("words", []), "model": civ.get("model")} if civ.get("url")
                else l["name"])
        self._save(store)
        return {"found": found, "not_found": missing, "failed": failed}
