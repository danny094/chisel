# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Parts in a reference picture: which pixels of a view sheet are the head, the hands, the legs ...

Agent first: the agent (or the person) says where the views are and puts one box per part; Chisel finds the
figure itself (everything that is not the plain background). Shapes labelled "ignore" take priority within their
boundaries. Other pixels go to the smallest covering part. Only rectangles can also catch unmarked pixels up to
4% of the view diagonal away. The masks say WHAT a part looks like in the picture; where a
3D model is cut is a separate step.

Pure numpy (no bpy, no PIL): pixels come in as an (H, W, 3|4) uint8 array, top row first; pictures go out as PNG
bytes. Coordinates are pixels of the stored reference picture (max 1024 px), origin top left.

mask      figure against background, shapes on the sheet, the figure of one view
assign    figure pixels -> part boxes
outline   outlines of a mask as polygons
sheet     the whole sheet: views, parts, checks
picture   tinted picture, pixel ruler, PNG
"""

from .mask import figures, foreground  # noqa: F401
from .picture import grid, legend, overlay, png  # noqa: F401
from .sheet import IGNORE, VIEWS, segment, view_guide  # noqa: F401
