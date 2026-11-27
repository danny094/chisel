# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""End-to-end check against a running Chisel server (stdlib only).

    python tests/smoke_test.py [http://127.0.0.1:8766] [--out DIR] [--live]

It creates objects and restores versions in the server's CURRENT project. Run it against a headless test
server with a scratch project (run_headless.py --port 8766 --project <scratch>); a server with the Blender
window (your real work) is refused unless --live is given.
"""

import base64
import json
import sys
import urllib.request
from pathlib import Path

BASE = next((a for a in sys.argv[1:] if a.startswith("http")), "http://127.0.0.1:8766")
OUT = Path(sys.argv[sys.argv.index("--out") + 1]) if "--out" in sys.argv else Path(".")
with urllib.request.urlopen(BASE + "/health", timeout=10) as _r:
    if json.load(_r).get("mode") == "gui" and "--live" not in sys.argv:
        sys.exit(f"{BASE} is a Blender with its window open (real work): the smoke test would change its current "
                 "project. Start a headless test server with a scratch project, or pass --live.")
_id = 0


def rpc(method, params=None):
    global _id
    _id += 1
    body = json.dumps({"jsonrpc": "2.0", "id": _id, "method": method, "params": params or {}}).encode()
    req = urllib.request.Request(BASE + "/mcp", data=body, method="POST", headers={
        "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
    with urllib.request.urlopen(req, timeout=600) as r:
        reply = json.loads(r.read())
    if "error" in reply:
        raise RuntimeError(reply["error"])
    return reply["result"]


def tool(tool_name, **args):
    name = tool_name
    result = rpc("tools/call", {"name": name, "arguments": args})
    text = result["content"][0]["text"]
    status = "ERROR" if result.get("isError") else "ok"
    print(f"[{status}] {name}: {text[:300]}")
    if result.get("isError"):
        raise SystemExit(f"{name} failed")
    for part in result["content"][1:]:
        if part["type"] == "image":
            path = OUT / f"smoke-{name}.png"
            path.write_bytes(base64.b64decode(part["data"]))
            print(f"       image saved to {path}")
    return result.get("structuredContent")


info = rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                          "clientInfo": {"name": "smoke", "version": "1"}})
print("server:", info["serverInfo"], "protocol:", info["protocolVersion"])
names = [t["name"] for t in rpc("tools/list")["tools"]]
print("tools:", ", ".join(names))

tool("scene_inspect")
tool("object_add", kind="torus", name="Knot", size=2.0, detail="high", location=[0, 0, 0.6])
tool("mesh_modify", object="Knot", operations=[{"op": "remesh_voxel", "voxel_size": 0.03}, {"op": "shade_smooth"}])
tool("sculpt_region", object="Knot", operation="inflate", center=[0.75, 0, 0.6], radius=0.4, strength=0.4,
     symmetric_x=True)
tool("sculpt_region", object="Knot", operation="crack", center=[0, -0.75, 0.85], radius=0.5, strength=0.15,
     scale=3.0)
tool("material_set", object="Knot", base_color=[0.55, 0.5, 0.44], roughness=0.8)
tool("mesh_analyze", object="Knot")
tool("render_preview", views=["front", "side", "three_quarter"], size=320, style="studio")
versions = tool("version_list")
print("versions:", [v["id"] for v in versions["versions"]])
tool("version_restore", id=versions["versions"][0]["id"])
tool("scene_inspect")
print("done")
