# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Run by ComfyUI's own Python (not Blender's): BiRefNet cut-out mask of one picture, saved as uint8 .npy.

    python cutout_birefnet.py COMFY_DIR BIREFNET_WEIGHTS IN.png OUT.npy

Same call as the TRELLIS runner uses for its cut-out (comfy.bg_removal_model)."""

import sys

import numpy as np
import torch
from PIL import Image

sys.path.insert(0, sys.argv[1])
import comfy.bg_removal_model as bgm  # noqa: E402

model = bgm.load(sys.argv[2])
px = torch.from_numpy(np.asarray(Image.open(sys.argv[3]).convert("RGB")).astype(np.float32) / 255.0)[None]
with torch.no_grad():
    mask = model.encode_image(px)[0].float().cpu().numpy()
np.save(sys.argv[4], (np.clip(mask, 0.0, 1.0) * 255 + 0.5).astype(np.uint8))
