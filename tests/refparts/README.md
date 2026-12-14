# Test sheets for "Teile im Bild" (refparts)

Eight view sheets (made with ChatGPT, 2026-12-06) to measure and improve how Chisel finds the parts of a figure in
a reference picture. Not part of the add-on zip.

| Folder / file | What it is |
|---|---|
| `samples/` | the sheets as PNG (1536 x 1024); Chisel stores references at max 1024 px, so 1024 x 682 |
| `agent_v1_boxes.py`, `agent/` | the agent's first marking (views + part boxes / polygons), as sent to `reference_parts_set` |
| `gold_silhouette/` | BiRefNet cut-out masks at the stored size (1024 x 682, 0..255): the yardstick for the figure itself |
| `gold_parts/` (to come) | the person's corrected parts, exported from the viewer: the yardstick for the parts |

Cases: 01 man with detail panels (hands, heads), 02 dark skin and black shorts on a dark background (low contrast),
03 robot, 04 armchair (front, side, top), 05 German shepherd (quadruped, overlapping legs), 06 thin alien,
07 woman on a light background, 08 man in grey shorts.

First run (colour rule against BiRefNet, IoU of the figure): 01 0.94, 02 0.80, 03 0.95, 04 0.98, 05 0.98, 06 0.95,
07 0.94, 08 0.97. The colour rule loses dark clothes and hair on a dark background (02) and bright skin on a light one
(07); since 0.43.0-dev.15 Chisel uses BiRefNet for the figure when the TRELLIS backend brings it.
