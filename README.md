# Chisel

**Your AI agent builds 3D models in Blender. You watch, point at things, and go back to any step.**

📣 [News & announcements](https://github.com/danny094/chisel/discussions/categories/announcements) · ❤️ [Sponsor Chisel](https://github.com/sponsors/danny094) · ⬇️ [Download the latest release](https://github.com/danny094/chisel/releases/latest)

![An agent builds a house in four steps; every step is a version](docs/readme/build.gif)

You tell your agent (Claude Code, Codex or any other MCP client) what you want. It builds it in a real Blender
scene, with real geometry you can open, edit and export. Chisel gives the agent the tools to do that well, and
gives you a live view of what it is doing.

## Why you would want this

**You see every step, and you can undo any of them.**
Every change the agent makes is saved as a version. A browser view shows the model live while it is being built.
Don't like where it went? Click an older version and continue from there. Nothing is ever lost.

**You point instead of explaining.**
Click on the model, write a note ("make the boots black", "this roof is too steep"). The agent reads your notes,
fixes exactly that spot and ticks the note off. You can also paint parts of a model and name them ("helmet",
"door"), and the agent works on them by name.

![The viewer: the model with two notes, the version list below, generators on the right](docs/readme/viewer.png)

**Work on one spot without losing your place.**
In Full mode, right-click the model and set an origin: Chisel makes a folder for that spot ("face", "nose")
and the view turns around it, so you can look at a nose or a hand from every side. Inside a folder you draw
masks: simple quad shapes laid onto the surface. They are your plan for the agent; it can read them
(`masks_list`) but never change them. Edit them like in Blender: extrude the whole selection (E), inset faces (I),
loop cut (Ctrl+R), knife, and bevel (Ctrl+B) as a modifier that Blender computes live; Quadrangulate and a Check
panel tidy the net, and the viewer shows exactly what Blender gets. On a lumpy scan a mask can follow the smoothed
shape instead of every dent, or be modelled freely in space for hard-surface parts.

**Guide lines where the model is washed out.** In Full mode, press `L` (or the curve button) and click points
on the model, like the pen in Illustrator: a click sets a corner, dragging makes a curve, Shift keeps 45° steps,
a click on the start closes the line, X / Y / Z lock a piece onto an axis. The properties of the selected
line show the exact angle of every piece, so you can type 0° instead of trusting your hand. Afterwards click a
point and move it like in Blender: G, then X / Y / Z, optionally a distance in metres. Pieces click in at clean angles (step in degrees, default 90°) and points click onto other guide points, so lines can be joined. Guide lines are global, not tied to a folder; they mark the intended edges
and contours, optionally mirrored or straight through space. The agent reads them with `guides_list`.

![Set an origin on the nose, name the folder, the view now turns around that point](docs/readme/origins.gif)

![Draw a mask on the eyelid: click four points, drag edges out, it stays on the surface](docs/readme/masks.gif)

![Retopology on a handgun scan: strips pulled out with E settle onto the scan](docs/readme/release-0.42.0/masks-scan-strips.gif)

**Picture to 3D on your own computer.**
Type what you want, get a picture, get a 3D model with colors. It runs on your graphics card (8 GB is enough):
no account, no credits, no upload. Chisel can set up the tested models for you.

![Text to picture with FLUX.2 klein, picture to 3D with TRELLIS](docs/readme/image-to-3d.gif)

**From rough mesh to a model you can use.**
Generated and scanned meshes are heavy and messy. Chisel has the steps to clean them up: find and name parts,
rebuild the mesh as clean quads, bake the fine detail into a normal map, bake materials, add a skeleton and a walk
cycle, export to GLB or FBX for your game engine.

![Dense mesh, named parts, retopology, normal map](docs/readme/game-ready.png)

**The agent checks its own work.**
It renders previews from several sides, compares them with your reference pictures, and measures the mesh (holes,
loose parts, overlaps, symmetry) instead of guessing.

## What makes Chisel different

Plenty of scripts let an AI send commands to Blender. Chisel is built around the person who has to live with the
result:

- **Versions for every step**, with branches when you jump back. The agent can restore them too.
- **A live viewer in the browser**: orbit, jump to front/side/top, play animations, browse versions, leave notes,
  add reference pictures with a comment, paint and name parts.
- **Notes and reference pictures go straight to the agent.** It reads what you wrote and what you showed.
- **Coarse tools instead of a thousand small calls.** One `build` call creates a whole house with materials,
  as one version. Fewer calls, fewer mistakes, lower cost.
- **Full mode:** you take over in Blender yourself; the agent waits until you are done.
- **Local AI that you control:** image models and 3D generators on your own graphics card, set up by a script,
  downloads only when you accept the license.
- **License guard:** generators whose license excludes your region are hidden from the agent.

## What you need

- **Blender 4.2 or newer.** Tested with Blender 5.2 on Windows 11. The add-on uses only what Blender ships with.
- **An agent that speaks MCP**, for example Claude Code or Codex.
- **Optional, for the local AI:** Windows 10/11, an NVIDIA graphics card with 8 GB, about 20 GB of disk space.
  WSL is needed for picture-to-3D (TRELLIS); images also work without it.

Other operating systems are untested. The viewer and the Blender panel speak English and German (the viewer has a
switch at the top; the panel follows Blender's interface language).

## Install

1. Download `chisel_mcp-<version>.zip` from the [Releases](../../releases) page.
2. Blender → *Edit → Preferences → Get Extensions* → menu at the top right → **Install from Disk…** → pick the zip.
3. Restart Blender.
4. In the 3D view press `N`, open the **Chisel** tab, click **Start server**, then **Open viewer**.

The server listens on `http://127.0.0.1:8765` (your own computer only). Port, project folder and an optional
access token are in the add-on preferences.

## Connect your agent

**Claude Code**

```
claude mcp add --transport http chisel http://127.0.0.1:8765/mcp
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.chisel]
url = "http://127.0.0.1:8765/mcp"
```

**Other clients:** use the Streamable HTTP address `http://127.0.0.1:8765/mcp`. If your client only supports
stdio, run the bridge `bridge/chisel_stdio.py` (inside the installed add-on folder) with Blender's own Python.

`127.0.0.1` is not tied to anyone's PC: on every computer it means "this computer". Chisel only answers there, so
nobody on your network can control your Blender. Your agent has to run on the same computer.

**Agent runs in WSL** (for example Claude Code in an Ubuntu terminal): in WSL's default network mode `127.0.0.1`
is the Linux side, not Windows, so the agent cannot reach Chisel directly. Two ways out:

1. **Bridge (no changes to your system):** WSL can start Windows programs, so let the agent start the bridge with
   Blender's Python on the Windows side. For Claude Code inside WSL:

   ```
   claude mcp add chisel -- "/mnt/c/Program Files/Blender Foundation/Blender 5.2/5.2/python/bin/python.exe" "C:\Users\<you>\AppData\Roaming\Blender Foundation\Blender\5.2\extensions\user_default\chisel_mcp\bridge\chisel_stdio.py"
   ```

   The first path is a Linux path (how WSL starts the program), the second a Windows path (how that program reads
   the file). Adjust the Blender version and user name.
2. **Mirrored network:** add `networkingMode=mirrored` under `[wsl2]` in `%USERPROFILE%\.wslconfig` and run
   `wsl --shutdown`. Then `127.0.0.1` is the same on both sides (Windows 11 22H2 or newer).

An agent can sort this out on its own: the skill below tells it how.

The folder `skill/chisel-blender/` holds a skill for agents: how to work with Chisel, conventions, a quality
checklist and helper scripts.

## Try it

Start a new conversation with your agent and ask, for example:

- *"Make a new Chisel project 'Well' and build a medieval stone well with a wooden roof and a bucket."*
- *"Make a picture of a wooden treasure chest, front view, plain background, and turn it into a 3D model."*
- *"Look at my notes in the viewer and fix them."*
- *"Clean up the soldier: find the parts, retopologize it to about 10k quads and bake a normal map."*
- *"Add a skeleton and a walk cycle, then export a GLB."*

Keep the viewer open next to it and watch.

## Local AI (optional)

Chisel ships without AI models. Run `setup\chisel_setup.cmd` in the add-on folder: it shows what it will download
and where, asks before it starts, and keeps everything you already have. With WSL it sets up all parts; without
WSL it sets up the image part directly on Windows. You can also load single models in the viewer under
**Image → Load models**, after accepting their license.

| Part | What for | Size | License |
|---|---|---|---|
| ComfyUI + BiRefNet | runs the image models, cuts out the background | ~4 GB | GPL-3.0 / MIT |
| FLUX.2 [klein] 4B | pictures that work well as input for 3D | 12.4 GB | Apache 2.0 |
| TRELLIS (image-large) | picture to 3D model with colors (needs WSL) | ~7.5 GB | MIT |
| Stable Diffusion XL Base (optional) | base for SDXL styles and LoRAs | 6.9 GB | CreativeML Open RAIL++-M |

Chisel finds models you already have (`models_scan`), including an existing ComfyUI in WSL or on Windows
(Desktop app, portable build or your own folder). You connect a model with one click in the viewer; agents can
use it but cannot connect or download anything themselves.

**Region:** set your region in the add-on preferences (default `EU`). Some models carry licenses that exclude
regions. TripoSG, for example, contains code under a Tencent license that does not apply in the EU, the UK and
South Korea; outside those regions it works and Chisel offers it. Cloud generators (Meshy, Tripo) work with your
own API key.

## Tools for agents

61 tools, plus `blender_python` if you allow it. The most important ones:

| Area | Tools |
|---|---|
| Look | `scene_inspect`, `mesh_analyze`, `render_preview`, `check_overlaps` |
| Build | `build`, `object_add`, `profile_extrude`, `scatter`, `place_on_surface`, `mesh_modify`, `sculpt_region` |
| Paint | `material_set`, `texture_project`, `paint_regions`, `paint_at`, `texture_bake` |
| Parts | `segment_view`, `segment_apply`, `parts_list`, `part_split`, `part_fit`, `part_merge` |
| Clean up | `part_retopo`, `normal_bake`, `remesh_local` |
| Animate | `rig_biped`, `animate_walk`, `attach_to` |
| Generate | `image_generate`, `asset_generate`, `models_scan` |
| Your input | `annotations_list`, `references_list`, `masks_list`, `guides_list` |
| History | `version_list`, `version_checkpoint`, `version_restore`, projects |

The full reference is served by the add-on itself at `http://127.0.0.1:8765/llms.txt`.

## Privacy and safety

- Everything runs on your computer. The server only answers on `127.0.0.1` and rejects requests from other
  host names; an access token is optional.
- Running arbitrary Python (`blender_python`) is off unless you switch it on.
- Chisel downloads models only when you click and accept the license, from the original source, at a fixed
  version, checked against its SHA-256 checksum.
- Your projects are plain folders under `Documents\Chisel\<project>`: scene, versions, renders, exports.

## License

Chisel is free software under the **GNU Affero General Public License v3.0 or later** (`AGPL-3.0-or-later`),
see [LICENSE](LICENSE). Copyright (C) 2026 danny and Chisel contributors.

You may use, change and share it, also commercially, as long as changed versions stay under the same license.
Because Chisel is a server, that also applies when someone offers a changed version to others over a network.
AI models, ComfyUI, TRELLIS and other programs that Chisel finds, sets up or downloads are not part of Chisel and
keep their own licenses. The viewer loads three.js and three-mesh-bvh (MIT) from cdn.jsdelivr.net.

## Build and test

```
blender --factory-startup --command extension build --source-dir chisel_mcp --output-dir dist
blender -b --factory-startup --python run_headless.py -- --port 8766 --project <empty folder> --fresh
python tests/smoke_test.py http://127.0.0.1:8766
python tests/mask_parity_test.py http://127.0.0.1:8766
```

The first line makes the installable zip in `dist/` (create that folder first). The other two start Chisel without a window and run a short
test of the main tools against it (any Python 3 works for the tests, Blender's own included). The last line checks
that the viewer draws masks exactly as Blender has them (it opens the viewer in a headless Edge or Chrome).

## Support Chisel

Chisel is free and built by a solo developer. If it saves you work, you can keep it going on
**[GitHub Sponsors](https://github.com/sponsors/danny094)** ❤️. Every sponsor helps, and so does a ⭐ on the repository
or telling others about it.

- 📣 New versions and plans: [Announcements](https://github.com/danny094/chisel/discussions/categories/announcements)
- 🐞 Bugs and wishes: [Issues](https://github.com/danny094/chisel/issues)
- ✉️ Contact: [trlon.devs.dk@gmail.com](mailto:trlon.devs.dk@gmail.com)
