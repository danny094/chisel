# Viewer modules

`../app.js` is only the entry: it imports every module (each wires its own buttons and listeners when it loads),
then starts the render loop and loads the data. Plain ES modules, no build step; three.js and three-mesh-bvh come
from the import map in `index.html`.

| Module | Holds |
|---|---|
| `icons.js`, `iconset.js` | the clay icons (32 x 32 SVG) of the mask editor: `data-icon="name"` in the page, `icon(name)` for buttons built later; each copy gets its own gradient ids |
| `core.js` | API calls with token, `$`, number formats, `ui` state, `showError`, `hooks` |
| `scene.js` | three.js scene, camera, controls, materials, the loaded model (`root`), animation, `loadVersion`, `toThree`/`toBlender`, note pins, shared state objects `fold` and `mk` |
| `loop.js` | jobs pill and `tick()`, the render loop |
| `gizmo.js` | axis gizmo and snapping the view to an axis |
| `viewortho.js` | an axis view is orthographic like Blender's Auto Perspective (1° field of view from far away); rotating away goes back to perspective |
| `references.js` | reference images: planes in the scene, upload form |
| `notes.js` | placing annotations |
| `paint.js` | paint mode (brush / fill on layers) |
| `versions.js` | history part of the scene panel (right column): rows per step, eye and bin on rows that added objects, hidden rows fold away |
| `objects.js` | objects part of the scene panel, for the shown version: hide in the viewer only, delete as a step by the person |
| `bottomdock.js` | the dock under the 3D view: Verlauf, Referenzen, Notizen, Netz, KI (tabs, fold, counters) |
| `models.js` | local AI models panel |
| `images.js` | workspace tabs (3D / Bild) and the Bild tab: prompt, model, LoRA switches, history, picture -> reference / 3D |
| `loratrigger.js` | LoRA trigger words in the Bild tab: chips, own words, auto-insert into the prompt, "Trigger abgleichen" (Civitai by checksum) |
| `projects.js` | project switch, the open project's name in the top bar, info card, notes list |
| `folders.js` | Full Mode folders with origin points, layer tree, main mesh layer |
| `mode.js` | `setMode` (watch / light / full) |
| `state.js` | `refresh()` and the server events |
| `controls.js` | top bar and player controls |
| `masks/` | the mask editor (Full Mode part 2), see below |
| `rail.js` | Full Mode: the tool rail left of the view (object, edit, sculpt, guides, threads) and the tool column next to it |
| `blendopen.js` | Chisel's file chooser: a .blend as a new project, or a Blender folder to link (start screen) |
| `start/` | the start screen (Figma "startscreen", `start.css`): `screen.js` (show on opening and from the CHISEL mark / "Projekte", left column, Esc, keys stay off the 3D view), `data.js` (`/api/start`, time ranges), `overview.js` (project cards, linked folders), `folderview.js` (a linked Blender folder: .blend files, subfolders, path), `cards.js` (project / file / folder cards, ⋯ menu), `popmenu.js` (one small menu at a time), `openmenu.js` ("Vorhandenes öffnen …"), `newproject.js` ("Womit möchtest du anfangen?"), `confirm.js` (delete question), `actions.js` (open, new, archive, delete, link); server side `project_shelf.py`, `start_routes.py` |
| `layout.js` | Full Mode: the head bars sit below the view's top row; the tool columns follow the visible head bar (--hb) |
| `focus.js` | the 3D view gets the keys back: a slider or tick lets go of the focus when the mouse comes onto the view |
| `sculpt/` | Sculpt mode (Full Mode): `brushes.js` (the brush math on a plain position array), `mesh.js` (Blender's points and triangles from /api/sculpt/mesh, shown in place of the step's object), `state.js` (settings, undo), `input.js` (mouse, spacing), `ring.js` (the brush ring on the surface), `normals.js` (surface directions only where points moved), `remesh.js` (Remesh button, key R), `parts.js` (parts list, Ctrl+click marks, right click merges), `ball.js` (Kugel +, key K), `studio.js` (Sculpt V4 studio layout: head bar, Netz menu, parts drawer), `threads.js` (thread data, drawing, who follows whom), `threadtool.js` (threads mode, key T: connect, extend, strength), `threadedit.js` (choose a thread, G / S, Alt+drag a point, Set Parent), `pose.js` (posing over threads); Blender side also `sculpt_remesh.py`, `sculpt_parts.py`, `sculpt_threads.py`, `ui.js` (head bar, brush shelf, blob, save); Blender side: `sculpting.py`, `sculpt_routes.py` |
| `guides/` | guide lines (Full Mode), global per project: `state.js` (data, server calls), `draw.js` (curve, mirror), `rest.js` (rests like a ruler on the high spots), `angles.js` (tilt, direction, axis lock), `props.js` (properties card under the layers), `grab.js` (G with X / Y / Z and typed distance, like Blender), `pick.js` (point or line under the mouse), `snap.js` (a point clicks onto another point or a clean angle), `snapui.js` (the snap switches in head bar and properties), `input.js` (mouse like the Illustrator pen), `tool.js` (button, head bar, keys), `panel.js` ("Hilfslinien" group above the folders) |

`masks/`: `state.js` (list, load, show/hide), `surface.js` (rest-pose copy of the model with a BVH: hits, closest
points), `draw.js` (net on the form, anchor points), `extruderegion.js` (E on the whole selection: faces, border edges, points, like Blender's Extrude Region), `inset.js` (Inset Faces: region or individual, even width like Blender) with `insetmodal.js` (I: width by mouse or number, I I individual), `retire.js` (old view materials disposed only after the new ones were drawn, so shader programs stay), `skin.js` (faces and edges between the stored points, flat like Blender), `offset.js` (display offset: pull toward the camera like Blender's Retopology overlay, extra lift in mm), `snap.js` (snapping to other masks and guide lines, render step) with `guidesnap.js` (the guide line targets), `uvpane.js` (the UV view next to the 3D view) with `uvexport.js` ("UV exportieren"), `rigid.js` (rigid points: planes for hard surfaces) with `rigidpanel.js` (the "Starr" panel), `modifiers.js` (bevel modifiers: edges follow their points, Blender computes the rounding) with `modview.js` (their preview) and `modpanel.js` (the "Modifier" rows), `straight.js` (the "Gerade" box: flat regions as protected planes) with `straightpanel.js` (box, preview, on/off) and `straightauto.js` (new faces join the planes while the box is on), `planecarry.js` (a whole plane travels along an axis move), `smoothsurface.js` (the smoothed model for the binding "Glatt", the same Taubin smoothing as Blender's `surface_smooth.py`) with `smoothbind.js` (which points are smooth, following edits; saving lays them onto it) and `bindview.js` (Edit Mode tints: Glatt blue, Frei violet, Frei im Raum green), `spacepanel.js` ("Frei im Raum": the whole mask free in space, no point laid onto the model), `automerge.js` ("Automatisch verbinden": G/E merge a point that landed exactly on another),
`pick.js` (screen-space picking), `edit.js` (net operations: move, insert, extrude, split, merge, delete),
`save.js`, `bar.js` (the bar over the model, select, create), `knife.js` (knife and ring cut), `loopcut.js` (Ctrl+R loop cut with preview and cut count), `skinline.js` (lines on the drawn net's skin, for previews), `triangulate.js` (n-gons into triangles exactly like Blender's polyfill), `parity.js` (`?check=parity`: the drawing compared with Blender), `bevelmodal.js` (Ctrl+B bevel: width, segments) with
`bevel.js` (the strips), `bevelfan.js` (the copies around one point) and `formpath.js` (lengths along the form), `cleanup.js`
("Netz aufräumen"), `quads.js` (shared quad helpers: angles, slivers, poles, joining triangles), `quadrangulate.js`
("Vierecke bilden", like Maya's Quadrangulate) with `ngonfill.js` (fills one n-gon), the "Prüfen" panel
(like Maya's Cleanup): `checks.js` (the checks), `checkfix.js` (repairs), `checkview.js` (red marks in the net),
`checkpanel.js` (ticks, counts, buttons), `fill.js` (fill a hole), `mesh.js` ("Netz erzeugen" -> server tool `mask_densify`),
`relax.js` (smoothing brush), `input.js` (mouse and keys of the editor), `rows.js` (mask rows in the layer tree).

## Rules that keep the modules working

- **A variable is only assigned in the module that declares it.** Imported bindings are read-only; other modules
  change state through functions of the owner (e.g. `stopAnimation()`, `setSpeed()`, `dropModel()` in
  `scene.js`) or through properties of shared objects (`mk.sel = …`, `fold.off`).
- **`core.js` and `scene.js` import no feature module.** Calls from them up into features go through `hooks`
  (`hooks.renderVersions`, `hooks.modelLoaded` …), which the feature modules fill when they load. Otherwise the
  load order turns upside down and a module would use a `const` of `scene.js` before it exists.
- **Nothing at module top level calls into another module's code.** Listeners and functions are fine; starting
  things (`tick()`, `refresh()`, `connect()`) happens in `app.js` after all modules are loaded.
- Test hooks for the browser: `window.chiselDebug` (set in `app.js`).
