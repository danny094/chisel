# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Curated color palettes as '#RRGGBB' (Chisel accepts hex directly) and hex -> linear conversion.

  palette.py                 list palettes
  palette.py comic           show one palette as JSON
  palette.py lin #F2C77F     hex (sRGB) -> linear [r, g, b] for other tools
"""

import json
import sys

PALETTES = {
    "comic": {
        "wall": "#F7E2B5", "roof": "#E0453A", "wood": "#7A4A2A", "brick": "#A8574A", "metal_gold": "#FFC93C",
        "window_glow": "#FFE27A", "grass": "#7CC45A", "leaves": "#4FAF4A", "trunk": "#8A5A34", "stone": "#9AA0A6",
        "water": "#4DB6E8", "skin": "#F5C6A0", "ink": "#1B1B1F",
    },
    "pastel": {
        "pink": "#F7C6D9", "mint": "#BFEBD8", "sky": "#BFD9F7", "butter": "#FBEFB0", "lilac": "#D9C8F2",
        "peach": "#F9D2B8", "cloud": "#F4F2EE", "slate": "#8D93A0",
    },
    "lowpoly": {
        "grass": "#6DBE45", "dirt": "#A9773F", "rock": "#7D8288", "snow": "#F2F5F7", "water": "#3A9AD9",
        "wood": "#8B5A2B", "leaves": "#2E8B57", "sand": "#E8D39A",
    },
    "realistic": {
        "concrete": "#A3A19C", "oak": "#9C7A54", "brick": "#8E4A3A", "slate_roof": "#4A4F57",
        "plaster": "#D9D4CA", "iron": "#5A5D61", "grass": "#5D7F3A", "glass": "#B9CCD6",
    },
}


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(text):
    text = text.strip().lstrip("#")
    return [round(srgb_to_linear(int(text[i:i + 2], 16) / 255), 5) for i in (0, 2, 4)]


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args:
        for name, colors in PALETTES.items():
            print(f"{name:10} {', '.join(colors)}")
    elif args[0] == "lin" and len(args) > 1:
        print(json.dumps(hex_to_linear(args[1])))
    elif args[0] in PALETTES:
        print(json.dumps(PALETTES[args[0]], indent=1))
    else:
        sys.exit(f"Unknown palette '{args[0]}'. Available: {', '.join(PALETTES)}")
