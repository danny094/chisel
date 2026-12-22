# Chisel

![Source: Chisel Core 0.44.0-dev.28](https://img.shields.io/badge/source-Core%200.44.0--dev.28-555) ![Blender 4.2+](https://img.shields.io/badge/Blender-4.2%2B-e87d0d) ![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-3a7) ![MCP optional](https://img.shields.io/badge/MCP-optional-4a7fb5)

**Model by hand in a browser workspace connected to Blender.** Start with a cube, shape a mesh with brushes, or lay out quads on a scan. Blender holds the scene and saves project versions as `.blend` files. You can use these workflows without an AI agent.

![The Chisel viewer in Edit mode. The top face of a cube is extruded upward, inset and pushed inward, then the view turns to show the new pocket.](docs/readme/core/chisel-hero.gif)

*Recorded in Core dev.104 · Extrude the top face of a cube, inset it, push it inward.*

[Deutsch](docs/notes-de.md) · [Changes and verification](docs/release-review.md) · [Changelog](CHANGELOG.md)

> **Development source 0.44.0-dev.28** · See the [unreleased changes](CHANGELOG.md#unreleased). For the published version, use [Chisel Core 0.43.0](https://github.com/danny094/chisel/releases/tag/0.43) and its [matching instructions](https://github.com/danny094/chisel/blob/0.43/README.md). Back up the project folder before testing.

## Make your first mesh

You need Blender, a WebGL-capable browser and the matching Core extension ZIP. The manifest specifies Blender 4.2 as its minimum. See the [review record](docs/release-review.md) for what was actually tested. The Core ZIP includes [three.js and three-mesh-bvh](chisel_mcp/viewer/vendor/SOURCES.json). The browser loads them from Blender’s local server, even on first use.

1. Save any open work. Start a separate Blender session for Chisel. Starting the server can resume a previous Chisel project.
2. In **Edit → Preferences → Get Extensions**, open the top-right menu and choose **Install from Disk…**. Select the unopened extension ZIP. Check that **Chisel MCP** is enabled under **Add-ons**.
3. In the 3D Viewport, press `N` to show the sidebar. Open **Chisel → Start server → Open viewer**. Keep Blender running. Use **Open viewer** again if you need a new browser session.
4. In the viewer, choose **New project → Edit → Primitive → Cube**. Leave **Pre-subdivide** off for six faces. Face selection is active. Click one face, press `E`, move the pointer and press `Enter` to confirm.
5. Click **Done** and check the project history. For an explicit checkpoint, verify the project name in Blender's **Chisel** panel and click **Save version**. Wait for the version to appear before opening a copy.

<p align="center"><img src="docs/readme/core/chisel-startcard.png" width="640" alt="New project in Chisel Core with Edit, Retopo and Sculpt."></p>

We’ve temporarily removed built-in image and 3D generation from Core. We plan to bring it back. The [optional MCP connection](#optional-mcp-connection) remains available.

## Choose a workspace

<table>
<tr>
<td width="50%"><img src="docs/readme/core/chisel-object.png" alt="Object mode with two copies of a cube, one of them rotated, and the object tools on the left."><br><b>Object</b></td>
<td width="50%"><img src="docs/readme/core/chisel-edit.png" alt="Edit mode with a cube whose top has an inset and an inward extrusion, and the edit tools on the left."><br><b>Edit</b></td>
</tr>
<tr>
<td width="50%"><img src="docs/readme/core/chisel-sculpt.png" alt="Sculpt mode with brush size, strength, X symmetry and brushes on the left, and a sculpted head shape in the view."><br><b>Sculpt</b></td>
<td width="50%"><img src="docs/readme/core/chisel-retopo.png" alt="Retopo mode with one quad placed on the surface of a sculpted head."><br><b>Retopo</b></td>
</tr>
</table>

*Screenshots from Core dev.104 in a test project.*

| Workspace | What to do there |
| --- | --- |
| **Object** | Select and position whole parts. |
| **Edit** | Model a free polygon mesh. Extrude faces, cut loops and isolate face groups. |
| **Sculpt** | Start with a compatible mesh or a new form. Save named masks and protect several areas at once. |
| **Rig** | Build joint chains and test poses. |
| **Retopo** | Open a reference mesh, then place and edit surface-bound quads. Existing retopology masks stay attached to their reference. |

Edit and Sculpt can use the same compatible mesh. Switching between them keeps the topology intact. Join keeps the original faces. An explicit voxel remesh rebuilds the surface.

## How it fits together

```mermaid
flowchart LR
  V[Browser viewer] <-->|live updates| S[Chisel server in Blender]
  S -->|Save version| B[("versions/*/scene.blend")]
  A["MCP client, optional"] -.->|/mcp| S
```

## Continue in Blender

Choose a **saved version** under `<project>/versions/<version>/scene.blend`. Copy it outside the project, open the copy in Blender and use **File → Save As…** for your own file. Check that the mesh you want is present. A viewport preview or an unfinished operation may not be in the saved geometry. Keep the Chisel project folder for its history and project data. Avoid editing the same file from two sessions.

## Optional MCP connection

For an MCP client, the default local endpoint is `http://127.0.0.1:8765/mcp`. Use the port shown in Blender. Core creates a private token for the Blender profile on first start unless you supplied one in preferences. A stdio client can launch the **installed** [bridge](chisel_mcp/bridge/chisel_stdio.py) with Python 3 and `--token-file` pointing to `chisel/mcp-token` under Blender's configuration directory. Keep credentials out of URLs, logs and issue reports.

## Development and support

- [Core packaging and tests](docs/mac-edit-dev.md) · [Viewer modules](chisel_mcp/viewer/js/README.md) · [Agent skill](skill/chisel-blender/SKILL.md)
- [Report an issue](https://github.com/danny094/chisel/issues) · [Contact](mailto:trlon.devs.dk@gmail.com) · [Announcements](https://github.com/danny094/chisel/discussions/categories/announcements) · [Sponsor Chisel](https://github.com/sponsors/danny094)

Copyright © 2026 danny and Chisel contributors. [GNU AGPL v3.0 or later](LICENSE). The viewer uses [three.js](https://github.com/mrdoob/three.js) and [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh), both under the MIT license.
