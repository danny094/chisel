# Viewer modules

`../app.js` is only the entry: it imports every module (each wires its own buttons and listeners when it loads),
then starts the render loop and loads the data. Plain ES modules, no build step; three.js and three-mesh-bvh come
from the import map in `index.html`.

| Module | Holds |
|---|---|
| `core.js` | API calls with token, `$`, number formats, `ui` state, `showError`, `hooks` |
| `scene.js` | three.js scene, camera, controls, materials, the loaded model (`root`), animation, `loadVersion`, `toThree`/`toBlender`, note pins, shared state objects `fold` and `mk` |
| `loop.js` | jobs pill and `tick()`, the render loop |
| `gizmo.js` | axis gizmo and snapping the view to an axis |
| `references.js` | reference images: planes in the scene, upload form |
| `notes.js` | placing annotations |
| `paint.js` | paint mode (brush / fill on layers) |
| `versions.js` | version list |
| `models.js` | local AI models panel |
| `images.js` | workspace tabs (3D / Bild) and the Bild tab: prompt, model, LoRA switches, history, picture -> reference / 3D |
| `projects.js` | project switch, info card, notes list |
| `folders.js` | Full Mode folders with origin points, layer tree, main mesh layer |
| `mode.js` | `setMode` (watch / light / full) |
| `state.js` | `refresh()` and the server events |
| `controls.js` | top bar and player controls |
| `masks/` | the mask editor (Full Mode part 2), see below |

`masks/`: `state.js` (list, load, show/hide), `surface.js` (rest-pose copy of the model with a BVH: hits, closest
points), `draw.js` (net laid onto the form, anchor points), `snap.js` (snapping to other masks, render step),
`pick.js` (screen-space picking), `edit.js` (net operations: move, insert, extrude, split, merge, delete),
`save.js`, `bar.js` (the bar over the model, select, create), `knife.js` (knife and ring cut), `cleanup.js`
("Netz aufräumen"), `fill.js` (fill a hole), `mesh.js` ("Netz erzeugen" -> server tool `mask_densify`),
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
