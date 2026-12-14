# Chisel Core · 0.43.0 source

The source on this branch is **Chisel Core 0.43.0**. No 0.43.0 ZIP has been published on GitHub. The [public release](https://github.com/danny094/chisel/releases/tag/0.42.0) is still 0.42.0. The repository includes optional source components that the [Core build](../tools/build_core.py) excludes.

## Changes in Core 0.43.0

### Model directly in Blender's scene

Start a project in **Edit** with a plane, cube or cylinder. Choose a simple starting mesh or enable **Pre-subdivide**. Move, rotate and scale selected geometry with live numeric controls. Use **Object** to position whole parts.

- **Polygon Edit** — Assign faces to groups, isolate several groups together or merge them into a chosen group. Protect edges and their endpoints. A temporary Bevel exclusion affects only that bevel.
- **Sculpt** — Work on a compatible mesh, add editable strands and paint a mask to protect points from brushes. Hiding the marking keeps protection active. The mask ends when you reload the mesh, remesh, switch parts or leave Sculpt.
- **Retopo** — Work against a reference mesh with surface-bound masks and guides. Switching modes keeps existing retopology data separate from free polygon modeling.
- **Saved versions** — Open a separate copy of a saved `scene.blend` in Blender to continue on its native geometry. Keep the Chisel folder for project history. A preview can differ from the saved mesh.

**Coming from 0.42.0?** Back up your project directory before trying a new build. Core omits the built-in image and 3D generators, model setup and related services. The optional MCP connection requires authentication. If you used an unauthenticated client, update its configuration using the [connection guide](../README.md#optional-mcp-connection). Use **Open viewer** in Blender for a fresh browser session.

## What we tested

We installed the 0.43.0 Core ZIP in two fresh Blender 5.3.1 profiles on macOS. Both background Blender sessions used the Install from Disk, Start server, Open viewer and Save version operators. The server reported 0.43.0 and 60 MCP tools.

- **Viewer** — A fresh WebKit view rendered the scene in German and English. Simulated mouse and keyboard input opened New project → Edit, created a cube, selected a face and confirmed a 12 mm extrusion with E and Enter. Both runs completed Done and Save version.
- **Saved geometry** — In each run we opened a copy of the saved scene in another Blender profile without Chisel. All 12 vertices, 20 edges, 10 faces and the face group assignments matched the saved result. The longest dimension measured 112 mm.
- **Local dependencies** — All five viewer modules loaded from Blender's loopback server. A test-only browser policy blocked external requests and scripts, and Blender ran in offline mode. This verifies the tested viewer flow. It does not cover all operating-system traffic, external assets, the Safari app or other platforms.

See the [dependency versions, hashes and licenses](../chisel_mcp/viewer/vendor/SOURCES.json) and the [development guide](mac-edit-dev.md).
