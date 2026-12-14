# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Run Chisel MCP without the Blender UI.

    blender -b --factory-startup --python run_headless.py -- [--port 8765] [--project DIR]
                                                            [--token TOKEN] [--allow-python] [--fresh]
                                                            [--backends DIR] [--region EU]
Cloud generators read MESHY_API_KEY / TRIPO_API_KEY from the environment.

Keeps running until the process is stopped (Ctrl+C).
"""

import argparse
import sys
import time
import webbrowser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402

from chisel_mcp import dispatch  # noqa: E402
from chisel_mcp.server import App  # noqa: E402


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(prog="run_headless.py")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--project", default=None, help="Project folder (default: ~/Documents/Chisel/default)")
    parser.add_argument("--token", default=None)
    parser.add_argument("--open-viewer", action="store_true", help="Open the browser with a private Viewer session")
    parser.add_argument("--allow-python", action="store_true")
    parser.add_argument("--fresh", action="store_true", help="Start with an empty scene even if versions exist")
    parser.add_argument("--backends", default=None, help="Folder with local generator backends")
    parser.add_argument("--region", default=None, help="License region, e.g. EU (or env CHISEL_REGION)")
    args = parser.parse_args(argv)

    app = App(project_root=args.project, host=args.host, port=args.port, token=args.token,
              allow_python=args.allow_python, mode="headless", backends_dir=args.backends, region=args.region,
              resume_last=args.project is None)

    from chisel_mcp import blender_ops

    bpy.ops.wm.read_factory_settings(use_empty=True)
    if args.fresh:
        blender_ops.claim_scene(app.project)  # an empty start on purpose: it is this project's scene
    else:
        loaded = blender_ops.open_project_scene(app.project)
        if loaded:
            print(f"Chisel: resumed project '{app.project.name}' from {loaded}")

    app.start()
    print(f"Chisel MCP ready: {app.url}/mcp", flush=True)
    print(f"Viewer: {app.viewer_url()}", flush=True)
    if args.open_viewer:
        webbrowser.open(app.viewer_launch_url())
    print(f"Project: {app.project.root}", flush=True)
    try:
        while True:
            if not dispatch.pump():
                time.sleep(0.02)
    except KeyboardInterrupt:
        pass
    finally:
        app.stop()


main()
