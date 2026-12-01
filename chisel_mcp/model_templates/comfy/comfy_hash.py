# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""SHA-256 of model files, as JSON on stdout: {path: hex digest or {"error": ...}}.

Runs with ComfyUI's Python where the files live (WSL or Windows), so paths are the ones ComfyUI uses.
Chisel asks Civitai with the digest for a LoRA's official trigger words; the file itself never leaves the PC.
    python comfy_hash.py /path/a.safetensors /path/b.safetensors
"""

import hashlib
import json
import sys


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(4 << 20), b""):
            h.update(block)
    return h.hexdigest()


if __name__ == "__main__":
    out = {}
    for p in sys.argv[1:]:
        try:
            out[p] = digest(p)
        except OSError as error:
            out[p] = {"error": str(error)[:160]}
    print(json.dumps(out))
