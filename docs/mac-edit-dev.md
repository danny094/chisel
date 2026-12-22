# Chisel Core · Local development

For the Core overview, start with the [README](../README.md) and [review summary](release-review.md). The full source tree includes optional components omitted from Core. Compare the staged package with [tools/build_core.py](../tools/build_core.py) when reviewing a build.

## Build and test

For an internal Core ZIP, use Python 3.11+ and Blender's Extension Builder. From the repository root, ensure `dist/` exists. Set `DEV_VERSION` to the source manifest version (currently `0.44.0-dev.28`) and `BLENDER` to the executable path.

```sh
python3 tools/build_core.py "$DEV_VERSION" --blender "$BLENDER"
```

To build 0.43.0, use the [0.43 source tree](https://github.com/danny094/chisel/tree/0.43) and run `python3 tools/build_core.py 0.43.0 --stable --blender "$BLENDER"`. The stable version must match the manifest and changelog. Both paths refuse an existing output file.

The recipe stages Core, checks its MCP catalog, calls Blender and compares the archive against the staged files before writing to `dist/`. Do not publish a development archive.

Use a dedicated Blender profile, a new disposable project directory and an unused loopback port. For the normal UI path, install the extension ZIP there and use **Chisel → Start server → Open viewer**. To test headless startup instead, put [run_headless.py](../run_headless.py) beside an extracted `chisel_mcp/` package. In that isolated environment on macOS, with 8767 free, run

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
  --python run_headless.py -- --fresh --port 8767 --project /path/to/isolated-parent/project --open-viewer
```

Use the browser session opened by the launcher. A bare Viewer URL does not establish a session. Factory startup alone does not isolate profile storage. Never share launch URLs or token values.

## Manual pass

Start a free cube in **Edit**. Check its six faces with **Pre-subdivide** off. Select a face, extrude once, check the result and undo. Check the face groups and save a version. Then open a separate project with a reference mesh for the Retopo checks below.

1. In **Retopo**, use
   **Ursprung setzen** and click the template, name it Kopf, then use
   **Flächen setzen** and confirm four points. Test **Ringe** on a cylindrical
   template, using two strokes. Cancel an additional draft and confirm that it
   created no mask.
2. Select a face and inspect the context actions. On a sole interior edge,
   verify Bevel is available, while Extrude and Split aren't. On an open border
   or a supported face selection, Extrude is available. Check Split with an eligible
   boundary-to-boundary interior chain.
3. Confirm a standard Bevel, inspect its generated preview and the modifier row
   under Teile, toggle its eye, then test Undo. Applying is a separate action.
4. Open and close Teile. Camera and canvas dimensions must stay fixed. With a
   face selected, inspect Exakt/Glatt/Frei and the separate whole-mask toggle.
   Mark a face Frei and confirm its original coordinates before moving it.
5. Draw an open guideline and check the strip preview, then a closed guideline
   and check the interior fill. Verify the preview does not add mask data.
   Netz anlegen creates a new mask in the chosen folder unless explicitly told
   to append to the selected mask. The native join-to-neighbors option remains.
6. Check the Anzeige controls without editing coordinates. In Netz, generate
   the active mask at a known edge length and verify the mesh in Blender.
   Use Fertig after the last save acknowledgement.

## Automated checks

    node tests/mask_selectpath_test.mjs
    node tests/mask_split_test.mjs
    node tests/mask_save_gate_test.mjs

The last test injects delayed and refused REST saves at the real UI handlers. It
checks that a failed geometry write blocks export and unlocking, even after a
successful modifier-only write, until geometry is saved again.

For the current Polygon Edit and Sculpt paths, also run

    node tests/mask_geometry_history_test.mjs
    node tests/sculpt_brushmask_test.mjs
    node tests/viewer_i18n_test.mjs

For end-to-end testing, see [smoke_test.py](../tests/smoke_test.py) and [mask_parity_test.py](../tests/mask_parity_test.py). Both change project state. Use a disposable server and scratch output only. Check client authentication against the target version before running historical harnesses. The parity check needs a compatible Chromium browser. An HTTP response or a passing geometry test does not verify rendered interaction.

In free Edit, check the **Tools** menu and the short right-click wheel separately. Check **J** with two nonadjacent vertices on one suitable face. Keep the Retopo checks above separate.
