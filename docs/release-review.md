# Chisel Core · Developer preview

This branch tracks the **0.43.0-dev.104** Core candidate. The [public release](https://github.com/danny094/chisel/releases/tag/0.42.0) is still 0.42.0. The repository includes optional source components that the [Core build](../tools/build_core.py) excludes.

## What's in this preview

### Model directly in Blender's scene

Start a project in **Edit** with a plane, cube or cylinder. Choose a simple starting mesh or enable **Pre-subdivide**. Move, rotate and scale selected geometry with live numeric controls. Use **Object** to position whole parts.

- **Polygon Edit** — Assign faces to groups, isolate several groups together or merge them into a chosen group. Protect edges and their endpoints. A temporary Bevel exclusion affects only that bevel.
- **Sculpt** — Work on a compatible mesh, add editable strands and paint a mask to protect points from brushes. Hiding the marking keeps protection active. The mask ends when you reload the mesh, remesh, switch parts or leave Sculpt.
- **Retopo** — Work against a reference mesh with surface-bound masks and guides. Switching modes keeps existing retopology data separate from free polygon modeling.
- **Saved versions** — Open a separate copy of a saved `scene.blend` in Blender to continue on its native geometry. Keep the Chisel folder for project history. A preview can differ from the saved mesh.

**Coming from 0.42.0?** Back up your project directory before trying a new build. Core omits the built-in image and 3D generators, model setup and related services. The optional MCP connection requires authentication. If you used an unauthenticated client, update its configuration using the [connection guide](../README.md#optional-mcp-connection). Use **Open viewer** in Blender for a fresh browser session.

## What we tested

- **Core dev.104** bundled Three.js and three-mesh-bvh. In a fresh WebKit session on macOS with Blender 5.3.1, the viewer loaded all five modules and a test model from Blender's local server. WebGL rendered the model. One test created a cube and selected a face. A later run did not register the selection, so repeatability and extrusion remain open.
- The test blocked an external request from the viewer page. It did not cover all system traffic, the Safari app or arbitrary external assets. See the [dependency versions, hashes and licenses](../chisel_mcp/viewer/vendor/SOURCES.json).
- **Core dev.103** passed an isolated background installation and project save on macOS. In a separate test, a copy of a saved scene opened in Blender without Chisel. Moving one face and saving under a new name preserved the tested group IDs and sampled UV. Back up your own work before testing.

See the [development guide](mac-edit-dev.md) for the build and manual checks.
