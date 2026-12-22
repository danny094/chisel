# Chisel Core · Verification notes

## 0.44 development

[Unreleased changes](../CHANGELOG.md#unreleased) cover the development branch through 0.44.0-dev.28. The current [public release is 0.43.0](https://github.com/danny094/chisel/releases/tag/0.43). The repository includes optional components omitted from the [Core build](../tools/build_core.py).

We installed the development package in disposable Blender 5.3.1 profiles on macOS and exercised the viewer with automated mouse and keyboard input in Firefox 162.0.1. We compared saved meshes in a separate Blender process. These checks cover the tested fixtures only.

- A grouped cube and a cube with group ID zero each produced 6,536 points at 32 voxels. The grouped cube retained six groups of 1,089 faces.
- Joining a cube and a sphere kept both islands. An explicit voxel remesh fused the overlapping volumes with either active target. Two separated volumes remained separate. The five voxel comparisons matched Blender with Preserve Attributes enabled.
- A local mask test retained five exterior faces. A separate two-mask test retained 581 protected faces and their weights. A saved but disabled mask stopped a destructive voxel rebuild without changing the mesh or version history.

## Archived verification for 0.43.0

The following notes describe the earlier release and its original mask behavior.

### Model directly in Blender's scene

Start a project in **Edit** with a plane, cube or cylinder. Choose a simple starting mesh or enable **Pre-subdivide**. Move, rotate and scale selected geometry with live numeric controls. Use **Object** to position whole parts.

- **Polygon Edit** — Assign faces to groups, isolate several groups together or merge them into a chosen group. Protect edges and their endpoints. A temporary Bevel exclusion affects only that bevel.
- **Sculpt** — Work on a compatible mesh, add editable strands and paint a mask to protect points from brushes. Hiding the marking keeps protection active. The mask ends when you reload the mesh, remesh, switch parts or leave Sculpt.
- **Retopo** — Work against a reference mesh with surface-bound masks and guides. Switching modes keeps existing retopology data separate from free polygon modeling.
- **Saved versions** — Open a separate copy of a saved `scene.blend` in Blender to continue on its native geometry. Keep the Chisel folder for project history. A preview can differ from the saved mesh.

**Coming from 0.42.0?** Back up your project directory before trying a new build. Core omits the built-in image and 3D generators, model setup and related services. The optional MCP connection requires authentication. If you used an unauthenticated client, update its configuration using the [connection guide](../README.md#optional-mcp-connection). Use **Open viewer** in Blender for a fresh browser session.

### What we tested for 0.43.0

We installed the 0.43.0 Core ZIP in two fresh Blender 5.3.1 profiles on macOS. Both background Blender sessions used the Install from Disk, Start server, Open viewer and Save version operators. The server reported 0.43.0 and 60 MCP tools.

- **Viewer** — A fresh WebKit view rendered the scene in German and English. Simulated mouse and keyboard input opened New project → Edit, created a cube, selected a face and confirmed a 12 mm extrusion with E and Enter. Both runs completed Done and Save version.
- **Saved geometry** — In each run we opened a copy of the saved scene in another Blender profile without Chisel. All 12 vertices, 20 edges, 10 faces and the face group assignments matched the saved result. The longest dimension measured 112 mm.
- **Local dependencies** — All five viewer modules loaded from Blender's loopback server. A test-only browser policy blocked external requests and scripts, and Blender ran in offline mode. This verifies the tested viewer flow. It does not cover all operating-system traffic, external assets, the Safari app or other platforms.

See the [dependency versions, hashes and licenses](../chisel_mcp/viewer/vendor/SOURCES.json) and the [development guide](mac-edit-dev.md).
