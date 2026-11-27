# How the recipes are built

All sizes in meters; `w`, `d`, `h` are width (X), depth (Y), wall height (Z). Front faces −Y.

## House (comic)

| Part | object_add | Placement |
|---|---|---|
| Walls | `cube`, dimensions `[w, d, h]`, bevel `min(w,d)*0.03` ×3, shade_smooth | center `z = h/2` |
| Roof | `prism`, dimensions `[w*1.2, d*1.22, h*0.68]`, bevel ×2 | `z = h + roof/2 - 0.02` (slight overlap hides the seam) |
| Door | `cube` `[w*0.22, 0.1, h*0.54]` | front face `y = -d/2`, `x = +w*0.2`, bottom on ground |
| Knob | `uv_sphere` size 0.08, gold metallic | just in front of the door |
| Windows | `cube` 0.1 thick, emissive yellow (`emission_strength` 1.5) | front `x = -w*0.22`, side `x = +w/2`, `z = h*0.6` |
| Chimney | `cube` `[w*0.14, w*0.14, roof*0.8]`, rotated 6° on Y | back-left of the roof |
| Ground | `cylinder` `[w*2.4, d*2.5, 0.1]` | `z = -0.05` |

Why it reads as "comic": oversized roof overhang, bevels on everything, flat saturated colors,
glowing windows, a slightly crooked chimney. Render with style `toon` for ink outlines.

## Tree

- Round: trunk `cylinder` (10 % of height wide, 45 % tall) + crown `ico_sphere` + `sculpt_region noise`
  (strength 0.12, scale 2.5) for a lumpy silhouette.
- Pine: trunk + three stacked `cone`s shrinking upward.

## Rock

`ico_sphere` detail high, squashed dimensions, `sculpt_region noise` strength 0.25 scale 1.8,
then `flatten` at the bottom so it sits on the ground.

## Table / chair

Top = beveled thin `cube`; legs = 6 cm square `cube`s inset 6 cm from the corners. The chair reuses the
table at seat height 0.45 m plus a back panel.

## Townhouse from a reference (only tool calls, no own geometry code)

Two `build` calls, all parts grouped and `replace: true`:

1. **Shell** (group `Haus`, `Dach`, `Schornstein`)
   - Walls: `object_add cube` `[1.7, 2.2, 3.1]` at z 1.55, bevel.
   - Roof: `object_add prism` `[2.15, 2.0, 1.05]`, `rotation_deg [0,0,90]` (ridge along Y, gable faces front).
   - Tiles: `scatter` on the roof, `side: top`, `pattern: grid`, `spacing [0.3, 0.26]`,
     `instance {kind: half_cylinder, size: [0.34, 0.25, 0.2]}`, `avoid: ["House_Gable"]`.
   - Curved gable: `profile_extrude`, `plane: xz`, `mirror: true`, `smooth: 4`, `depth 0.2`, half outline
     `[[-1.03,3.08],[-1.03,3.4],[-0.9,3.48],[-0.55,3.62],[-0.3,3.98],[-0.12,4.22],[0,4.26]]`, placed at y = front.
   - Chimney: `object_add` anywhere high, then `place_on_surface {target: roof, side: top, at: [x, y], sink: 0.3}`;
     cap the same way onto the chimney.
2. **Details** (groups `Tuer`, `Fenster`, `Steine`, `Laternen`)
   - Corner stones: `scatter` `side: front`, `pattern: grid`, `stagger: false`,
     region spanning exactly the two corners, spacing = wall width and 0.38 m.
   - Wall stones: `scatter` `pattern: random`, `count 9–11`, `min_distance 0.32`, `rotation_jitter_deg 14`,
     `avoid: [door, corner stones]`.

Then `check_overlaps` → fix only what it reports → one `render_preview` with `compare_reference`.
