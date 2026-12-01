---
name: chisel-blender
description: Model, sculpt, generate and review 3D assets in a live Blender scene through the Chisel MCP server (tools like scene_inspect, build, object_add, render_preview, asset_generate). Use whenever the user wants something created or changed in Blender, asks for a 3D model, prop, building, character blockout or scene, mentions Chisel, the Chisel viewer, annotations or reference images, or wants a 3D generator (TripoSR, TRELLIS, Hunyuan, Meshy, Tripo) run.
---

# Chisel for Blender

Chisel is a local MCP server inside Blender. You change the scene with tools; the person watches every
checkpoint live in a browser viewer, pins annotations on the model and adds reference images.

## 0. Before anything

Run `scripts/check_server.py` (or call `scene_inspect`). It tells you: online?, mode, **locked** (user is
editing; do not write), versions, open annotations and references. If offline, ask the user to start the
server in Blender (`N` panel → Chisel → Start server). Do not try to start Blender yourself unless asked.

Python for the scripts: any Python 3.8+. On Windows without Python on PATH use Blender's own:
`"C:/Program Files/Blender Foundation/Blender <ver>/<ver>/python/bin/python.exe"`.

### Cannot reach Chisel? Check where you run

Chisel listens only on `127.0.0.1:8765` (port can differ, see the add-on preferences) of the Windows PC that runs
Blender, and it rejects other addresses on purpose. Scanning IPs or ports will not help.

- **You run in WSL** (`uname -r` contains `microsoft`, or `/proc/version` mentions WSL) and
  `curl -s -m 3 http://127.0.0.1:8765/llms.txt` fails: you are in WSL's NAT network, where 127.0.0.1 is Linux.
  Fix it yourself with the bridge, which runs on the Windows side through WSL interop:
  1. Blender's Python: `ls -d /mnt/c/Program\ Files/Blender\ Foundation/Blender\ */*/python/bin/python.exe`
     (take the newest).
  2. The bridge in the installed add-on:
     `ls -d /mnt/c/Users/*/AppData/Roaming/Blender\ Foundation/Blender/*/extensions/*/chisel_mcp/bridge/chisel_stdio.py`
  3. Test: `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}' | "<python.exe>" "$(wslpath -w "<bridge>")"`
     must print a result with `serverInfo`.
  4. Register it as a stdio MCP server, the script path in Windows form (`wslpath -w`). Claude Code:
     `claude mcp add chisel -- "<python.exe>" "<bridge, Windows path>"`; then the session must be restarted
     to load the new server. Codex: `command = "<python.exe>"`, `args = ["<bridge, Windows path>"]`.
  The other fix, `networkingMode=mirrored` in `%USERPROFILE%\.wslconfig` plus `wsl --shutdown`, changes the
  person's system and stops all WSL sessions: only suggest it, never do it yourself.
- **You run in a container or on another machine:** Chisel is not meant to be reachable there. Tell the person;
  for a headless server they can start `run_headless.py --host <address> --token <secret>` themselves.
- **Same PC, still nothing:** the server is probably not started, see above.

## 1. The working loop

0. **Right project:** one creation = one project. `project_list` shows them and which one is open. Something
   new → `project_new {name}` (saves the current scene, starts empty). Continue older work → `project_open`.
   Never build an unrelated object into the open project.
1. **Read intent:** `references_list` (comments say what to take from each image) and `annotations_list`.
2. **Plan in big steps:** blockout → shape → details → materials → check. Say the plan in one line.
3. **Build coarse:** one `build` call per step (many objects, ONE checkpoint). Give `object_add` its
   `dimensions`, `material` and `modifiers` directly. Never one call per property.
4. **Check numbers first:** `mesh_analyze` (holes, non-manifold, parts, symmetry). Cheap.
5. **Look only when shape matters:** first `check_overlaps` (free), then `render_preview` with 2–3 views
   in one image. `studio` is fast; `final` shows true colors and glow; `toon` adds ink outlines. Working
   from a reference image: `compare_reference: "r0001"`, `style: "final"`, `backdrop: "light"` puts the
   reference next to your render in ONE image. Images cost ~1–2k tokens each.
6. **Close the loop:** `annotation_resolve` with a short note per handled annotation. Tell the user
   which version to look at.

Budget: aim for ≤ 10 tool calls per user request. Some hosts cap MCP calls per turn (e.g. 16).

## 2. Conventions

- Meters, **Z up**, the **front faces −Y** (viewer axis gizmo: −Y = Vorne). Ground is z = 0.
- `location` of object_add is the object **center**: a 1.4 m tall wall sits at z = 0.7.
- Typical sizes: door 2.0 × 0.9 m, room height 2.5 m, table 0.75 m, chair seat 0.45 m, person 1.75 m.
  Stylized/comic: exaggerate (big roof, chunky door, slightly tilted chimney), bevel everything.
- Colors: `'#RRGGBB'` hex (like a color picker). `scripts/palette.py comic` lists tested palettes.
- Every write saves a checkpoint; `version_restore` undoes. Prefer restoring over manual repair.
  `build` calls become **milestones** in the viewer, single edits become collapsed steps: so put each
  meaningful stage into one `build` with a clear German label ("Grundform", "Details", "Farben").

## 3. Tool cheat sheet

| Need | Tool |
|---|---|
| Several objects/changes at once | `build {label, steps:[{tool, args}]}` |
| Primitive with size, material, bevel | `object_add {kind, dimensions, location, material, modifiers, group, replace}` — kinds incl. `prism` (gable roof), `wedge`, `pyramid`, `half_cylinder` (barrel tile, arch) |
| Outline → solid (gables, arches, signs) or turned shapes (vases, columns) | `profile_extrude {points, mode: extrude\|lathe, plane, depth, mirror, smooth}` |
| Many small parts on a surface (roof tiles, wall stones, rivets, leaves) | `scatter {target, side, pattern: grid\|random, region, instance, avoid}` — ONE merged object |
| Put something exactly on a surface (chimney on roof, lamp on table) | `place_on_surface {object, target, side, at, sink}` — no height math |
| Find parts poking through each other | `check_overlaps` — before rendering; scatter/placed parts are not checked against their target |
| Rebuild one part | same name + `replace: true`, or `group_delete {group}` then build again |
| Custom shape nothing else covers | `mesh_from_data {vertices, faces}` (last resort) |
| Cut/merge | `object_boolean` (difference/union/intersect) |
| Remesh, bevel, smooth, mirror, decimate, fill holes, symmetrize | `mesh_modify {object, operations:[...]}` |
| Organic deformation (bulge, flatten, noise, cracks, move) | `sculpt_region` — remesh first if low-poly |
| Generate a model from text/image | `asset_backends` → `asset_generate` → `job_wait` |
| Slow work | add `background: true`, then `job_wait` (repeat until done) |
| User's notes/images | `annotations_list`, `references_list`, `reference_get` |

## 4. Recipes (ready `build` requests)

`scripts/recipe.py` prints a complete `build` request; add `--send` to run it directly:

```
recipe.py house --name Haus --width 2 --depth 1.6 --style comic --send
recipe.py tree --name Baum --kind pine --at 3 1 0 --send
recipe.py rock|table|chair|fence ...
```

Use them as a starting point, then adjust with one more `build`. Read `references/recipes.md` for how
the house is put together if you need to build something similar by hand, and for the townhouse example
that uses profile_extrude, scatter and place_on_surface (no own geometry math needed).

Organize every model in groups (`Haus`, `Dach`, `Steine`, `Tuer` …) and always pass `replace: true`:
then any part can be redone by resending just its step.

## 5. Generators

- No generator listed? `models_found` shows the last disk scan. If nothing was scanned, ASK the person which
  drives/folders to scan, then `models_scan {roots}` → `job_wait` → `models_found`. Status `bindable` means
  the PERSON must click "Anbinden" in the viewer (Generatoren); you cannot bind. `blocked` = license/region.
- What local generators are good at: organic/sculptural masses (rocks, creatures, statues, props) from ONE
  clean image of a single object, 3/4 view. They give soft, coarse shapes (TripoSR ~150k tris, vertex colors).
  Crisp architecture and hard-surface parts are usually better built with object_add/profile_extrude/scatter;
  combine both: generated mass as base or for organic details, tools for clean edges.
- After import: `mesh_modify` [`remove_small_parts`, `decimate` (ratio ~0.2), `shade_smooth`]; check which side
  faces -Y with `render_preview` views front/side and fix with `object_transform rotation_deg` + `apply_transform`.

- `asset_backends` lists only backends allowed for the configured license region, with `available`
  and a `reason` if one cannot run. Never work around a hidden backend.
- Text prompts for generators: one object, style, materials, proportions, "single object, centered,
  no ground plane, no text". For image input prefer a clean reference with a plain background.
- Generation always returns a job. Poll `job_wait`; it waits up to 8 s per call.
- After import: `mesh_analyze` → usually `mesh_modify` with `merge_by_distance`, `fill_holes`,
  `recalc_normals`, maybe `decimate`; then materials.

## 6. Characters and animation

- Pick the generator: `triposg` (detailed shape, no color, ~2 min, best for characters/props) then
  `texture_project`; `triposr` (fast, soft, vertex colors) for quick drafts.
- Character from an image: `asset_generate {backend, reference_id, height: 1.8}`. The result is
  turned to face -Y when it has colors (Chisel matches 4 renders against the input image: `facing` in the
  result). Colorless results (TripoSG) keep the generator's orientation, which faces -Y. Never rotate by eye.
- Texture choice: `texture_project` is close to the photo but carries its lighting and smears on the sides.
  `paint_regions` (agent texturing) is clean from every side. First `regions_auto {object}` (body parts:
  head, torso, hips, arm/hand/leg/foot .L/.R) and, on a textured model, `regions_auto {method: colors}`;
  then paint by name: `{parts: ["leg.L", "leg.R"]}`; body + color names intersect
  (`["foot.L", "foot.R", "dark_brown"]`), `min`/`max` boxes narrow further (later regions win). Typical set:
  base camo/fabric, vest, backpack (y > 0.1), belt, boots (z < 0.22), soles, hands (|x| > 0.63 in T-pose),
  face, helmet. Then ALWAYS `texture_bake {object, background: true}` before `file_export`.
- Parts the person painted in the viewer (Markieren) beat every guess: `parts_list` first; `painted` names
  (Helm, Gesicht, Stiefel, ...) go straight into `paint_regions {regions: [{name, parts: ["Stiefel"], colors}]}`
  (no base = the rest keeps its texture) or `paint_at {parts}`. Unclear borders? Ask the person to mark
  them instead of guessing boxes. `part_split {object, parts: ["Helm"], name: "Helm"}` makes a separate
  asset that still follows the rig; export it alone with `file_export {filename, objects: ["Helm"]}`.
- The person's viewer notes on the model (annotations_list: context has object, part, color_part,
  painted_part) →
  `paint_at {annotation, colors, name}`: repaints the clicked part, `mirror_x` for both sides, `parts` +
  `max` for exact areas (boots: parts [foot.L, leg.L], max [null, null, 0.3]). Works after texture_bake;
  then re-run `texture_bake {ao: 0}` (the old image already has AO).
- Detail pass (sharper hands, head, boots, any part): a whole figure from one image blurs small parts. Cut a
  close-up of the part from the sheet, `reference_add` it, generate it alone (`asset_generate`, colors false),
  then `part_fit {object: body, part: "Hand_R", region_box: [x0,y0,x1,y1] (pixels of the part on the front
  reference the body came from), detail_view}`. detail_view = where the close-up's camera stands (front -Y,
  back +Y, side +X, left -X, top +Z, bottom -Z): a back-of-hand photo of the right hand hanging at -X is "left";
  in T-pose (palms down) a back-of-hand photo is "top". region_box is in pixels of the STORED reference
  (max 1024 px, see references_list width/height), not of the original file. It aligns to
  the rough part, picks size/orientation by silhouette in all view references, cuts the rough part away and
  trims the new one into the model. Do several parts in one `build`. Read `warnings` (IoU < 0.6 = the close-up
  shows another pose or the box is off) and check one close render. Never place detail parts by rules or eye.
  Fit onto the body as the generator made it: a region that already holds a hand-placed or wrong part misleads
  the alignment, so restore the version before such edits first. Parts fitted earlier count for the outline.
- One closed mesh (for rigging, printing, sculpting): after ALL detail parts are fitted, `part_merge {object:
  body, part}` per part welds it into the body's hole with a smooth band (any shape; ~5 s each). Faces keep
  their source in the attribute `chisel_part` (0 = body, n = n-th entry of the object's `chisel_parts`). An
  ANGLE/TOPOLOGY/NOT_STAR_SHAPED error changed nothing: keep the part separate and tell the person. Never merge
  add-ons (helmet, backpack). Check one close render of each seam.
- Uneven or crusty spots (a seam, stretched band, generator crust, a spot from a viewer note): `remesh_local
  {object, part}` (that part's seam) or `{object, center: note.point, radius}` or `{object, vertex_group}`. Only
  that region changes; smooth 0 keeps the shape exactly, the default 3 also softens small details there.
- Clean quad topology (for animation, sculpting, games): first find the parts (segment_view/segment_apply), then
  `part_retopo {object, target_faces, density: {"hand_L": 3, "hand_R": 3, "face": 2}}` (a job: job_wait). Result
  is a NEW object `<object>_retopo` with the parts on it; loops follow the part borders, dense parts get up to 3x
  the quads (more detail overall = higher target_faces: ~10000 for a full body, ~4000 for a head). Read
  `attempts`, `loops_follow_borders` and `notes`, then check renders from 3 sides with wireframe.
  Then `normal_bake {object: "<object>_retopo"}` (a job) brings the fine details back as a normal map (source found
  automatically, original unchanged and then hidden: `object_visibility` shows it again); check one close
  `render_preview` with style final (studio does not show it).
- Game-ready from the person's masks (they drew the topology in Full Mode; generated models like TRELLIS are open
  and double-walled, so part_retopo / QuadriFlow may refuse them): `masks_list` first and read `coverage`; an
  unmasked area of some size is left out by the net, so ask the person before dropping it. Then ONE net for the
  model: `mask_densify {folder: "<top folder>", edge_mm}` (or `masks: [...]`; each mask alone only for loose
  pieces). Read `not_snapped_points` (gaps where masks were not snapped together: tell the person) and
  `off_surface_mm_max`. Then `texture_bake {object: "<net>", background: true}`: a net takes color, details and
  roughness from the model it lies on automatically (the original stays visible and unchanged). Check one close
  `render_preview` style final, then `file_export` the net. The face attribute `chisel_net_part` keeps which mask
  every face came from.
- Refine one part with an image model: `segment_view {object, view, kind: "face", part: "head"}` frames that part,
  box its sub-parts on that view (and on back/side views: unseen faces otherwise inherit the nearest box, e.g.
  ears taking over the back of the head), then `segment_apply {..., within: "head"}`.
- Find the parts of any model (before cutting, retopo, per-part colors): `segment_view {object, view, kind}`
  (humanoid / quadruped / vehicle / furniture / other) for front and back; the answer's `guide` gives the labels
  and where borders go (body creases, never clothing hems: a leg starts at the groin). Name tight boxes on each image; small parts: `segment_view {view, zoom: box}` and box
  them on the close-up (view "front~1"); then ONE `segment_apply {object, regions: [{view, label, box}]}` with all
  boxes. Labels: short names, `_L`/`_R` = the model's own sides. The parts become the person's paint layers.
  Finer parts inside one part (head -> face, eyes, nose, mouth, ears): `segment_view {kind: "face"}` (+ zoom on
  the head), box the sub-parts, then `segment_apply {..., within: "head"}`: only that part is split, the rest stays,
  new parts get colours the object does not use yet.
- Build in layers (any object: figure, vehicle, furniture): base model WITHOUT add-ons first (figure in clothes
  and boots, car body), then each rigid add-on (helmet, backpack, holster, mirror, handle) generated alone and
  put on with `part_fit {mode: "add", part, region_box (on a view reference that SHOWS the add-on),
  region_reference, detail_view, views}`. If the project also has views of the bare model, pass views = the
  dressed ones. Nothing is cut (cut: true removes model parts hidden inside). Read `part_inside_figure` (< 0.85 =
  wrong box/orientation) and `depth_scale` (a single photo cannot show depth; the side views set it). Soft
  clothing is not an add-on: keep it in the base model.
- Separate accessories never follow the rig by themselves: `attach_to {object, target: body}` after
  rig_biped (mode bone = rigid on the nearest bone, mode skin = bends with the body).
- Keep more triangles for close-ups: `decimate {target_tris: 150000}` for hero characters, ~30000 for props.
- `mesh_analyze` symmetry_x_percent > 97 → add `symmetrize {direction: "-X"}` before decimating.
- Sharp all around: ask the person for back/side photos and add them as references with `view`;
  `texture_project` uses them automatically (one side photo also covers the other side when symmetric).
- One `build`: `mesh_modify` [remove_small_parts, decimate (TripoSG 0.1-0.3, TripoSR ~0.6), shade_smooth] →
  `texture_project {object}` (uses the generator's cut-out input; back: "blur" default = soft colors, no mirrored face) → `rig_biped {object}` →
  `animate_walk {rig, root_motion: false|true}`. In place (false) is the game-loop default; true walks forward.
- `job_wait` waits up to 55 s (default 45) and returns as soon as the job ends: a 2-minute generator needs
  ~3 calls. Never poll with short waits.
- Verify motion with numbers or ONE render: `render_preview {views:["side","front"], frames:[1,7,13], size:256}`
  (~530 tokens for six poses). Never use many single viewer screenshots.

## 7. Quality checklist before you say "done"

- `mesh_analyze`: watertight where it should be, no stray parts, triangle count sensible
  (props < 50k, hero objects < 300k).
- Names are meaningful (`House_Roof`, not `Cube.004`).
- One look with `render_preview` (style `final` or `toon` for stylized work).
- Open annotations answered, version id reported to the user.

## 8. Errors

- `LOCKED`: the user is editing in Full Mode. Stop writing, tell them you are waiting.
- `build stopped at step N`: earlier steps are saved as "(teilweise)"; fix that step and send only the rest.
- Timeouts or very slow calls: repeat with `background: true` and `job_wait`.
- Full reference of all tools: `scripts/chisel.py docs` (same as `GET /llms.txt` on the server).
