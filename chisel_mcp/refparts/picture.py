# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Pictures for people and agents: the sheet tinted by its parts, the sheet with a pixel ruler, PNG bytes."""

import struct
import zlib

import numpy as np

PALETTE = [(230, 25, 75), (60, 180, 75), (255, 225, 25), (0, 130, 200), (245, 130, 48), (145, 30, 180),
           (70, 240, 240), (240, 50, 230), (210, 245, 60), (250, 190, 212), (0, 128, 128), (220, 190, 255),
           (170, 110, 40), (255, 250, 200), (128, 0, 0), (170, 255, 195), (128, 128, 0), (255, 215, 180)]
_DIGITS = ["111101101101111", "010110010010111", "111001111100111", "111001111001111", "101101111001001",
           "111100111001111", "111100111101111", "111001001001001", "111101111101111", "111101111001111"]


def _base(label):
    return label[:-2] if label[-2:] in ("_L", "_R") else label


def _colors(names):
    order = list(dict.fromkeys(_base(label) for _, label in names))
    out = {}
    for _, label in names:
        c = np.array(PALETTE[order.index(_base(label)) % len(PALETTE)], float)
        out[label] = tuple(c * 0.6 if label.endswith("_R") else c)  # the right side a darker shade of the left
    return out


def legend(names):
    return {label: "#%02x%02x%02x" % tuple(int(c) for c in rgb) for label, rgb in _colors(names).items()}


def overlay(px, labels, names, views=None, alpha=0.5):
    """The picture with every part tinted in its colour and a thin dark border between parts; view boxes dashed,
    ignore boxes dotted grey."""
    out = px[..., :3].astype(np.float32)
    colors = _colors(names)
    for i, (_, label) in enumerate(names, 1):
        m = labels == i
        out[m] = out[m] * (1 - alpha) + np.array(colors[label], np.float32) * alpha
    edge = np.zeros(labels.shape, bool)
    edge[:-1] |= labels[:-1] != labels[1:]
    edge[:, :-1] |= labels[:, :-1] != labels[:, 1:]
    out[edge] = out[edge] * 0.25
    img = np.clip(out, 0, 255).astype(np.uint8)
    for v in views or []:
        _dashed(img, v["box"], (255, 255, 255))
        for ig in v.get("ignore", []):
            _dashed(img, ig["box"], (150, 150, 150), dash=2)
    return img


def _dashed(img, box, color, dash=6):
    x0, y0, x1, y1 = box
    x1, y1 = min(x1, img.shape[1]) - 1, min(img.shape[0], y1) - 1
    for x in range(x0, x1 + 1):
        if (x // dash) % 2 == 0:
            img[y0, x] = color
            img[y1, x] = color
    for y in range(y0, y1 + 1):
        if (y // dash) % 2 == 0:
            img[y, x0] = color
            img[y, x1] = color


def _text(img, x, y, text, color, scale=2):
    for ch in text:
        if ch.isdigit():
            for i, bit in enumerate(_DIGITS[int(ch)]):
                if bit == "1":
                    yy, xx = y + (i // 3) * scale, x + (i % 3) * scale
                    img[max(0, yy):yy + scale, max(0, xx):xx + scale] = color
        x += 4 * scale


def grid(px, figs=None, step=50):
    """The picture with a pixel ruler (a line every `step` px, numbered every 100) and the found shapes boxed,
    so an agent can name boxes in exact pixels."""
    img = px[..., :3].copy()
    h, w = img.shape[:2]
    for x in range(0, w, step):
        img[:, x] = (img[:, x].astype(np.int16) * 0.5 + (60 if x % 100 else 110)).clip(0, 255).astype(np.uint8)
        if x % 100 == 0 and x:
            _text(img, x + 2, 2, str(x), (255, 255, 0))
    for y in range(0, h, step):
        img[y] = (img[y].astype(np.int16) * 0.5 + (60 if y % 100 else 110)).clip(0, 255).astype(np.uint8)
        if y % 100 == 0 and y:
            _text(img, 2, y + 2, str(y), (255, 255, 0))
    for i, f in enumerate(figs or [], 1):
        _dashed(img, f["box"], (0, 255, 255))
        _text(img, f["box"][0] + 3, f["box"][1] + 3, str(i), (0, 255, 255), 3)
    return img


def png(img):
    """PNG bytes of an (H, W, 3|4) uint8 array."""
    h, w, c = img.shape
    raw = b"".join(b"\x00" + img[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6 if c == 4 else 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))
