# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""The viewer must draw the masks exactly as Blender has them (stdlib only).

    python tests/mask_parity_test.py [http://127.0.0.1:8766] [--tol 0.001] [--keep] [--browser PATH] [--preflight]

Against a headless test server with a scratch project (run_headless.py --port 8766 --project <scratch> --fresh):
it adds a base object and test masks with the awkward cases (bent quads, a quad Blender splits along 1-3, n-gons
with points on one edge as a limited loop cut leaves them, a triangle, a mirrored mask, two masks sharing points),
then opens the real viewer in a headless Edge/Chrome with ?check=parity (it posts its report to the server). The viewer compares every vertex of the
fill and wire it sends to the GPU with the mask objects Blender reports (/api/masks/blender), both ways. Exit 0 =
identical within --tol millimetres. Use --preflight with Node 22.4+ for a fresh-profile import check before
parity. The same browser tab loads the viewer's Three.js, OrbitControls, GLTFLoader and BVH modules via its
normal network configuration. CDN/import failures print the URL and browser error. Without --keep the test masks are removed again.
"""

import glob
import json
import math
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid

BASE = next((a for a in sys.argv[1:] if a.startswith("http")), "http://127.0.0.1:8766")
TOL = float(sys.argv[sys.argv.index("--tol") + 1]) if "--tol" in sys.argv else 0.001


def call(method, path, body=None):
    req = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            text = r.read()
    except urllib.error.HTTPError as error:
        raise SystemExit(f"{method} {path}: {error.code} {error.read().decode(errors='replace')}") from None
    return json.loads(text) if text else None


def tool(tool_name, **args):
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool_name, "arguments": args}}
    req = urllib.request.Request(BASE + "/mcp", data=json.dumps(body).encode(), method="POST", headers={
        "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
    with urllib.request.urlopen(req, timeout=600) as r:
        reply = json.loads(r.read())
    if "error" in reply or reply["result"].get("isError"):
        raise SystemExit(f"{tool_name} failed: {reply}")


def leftovers():
    """remove what an earlier run kept (--keep): the "Parity" folder with its masks and the base object"""
    for folder in call("GET", "/api/folders").get("folders", []):
        if folder.get("name") == "Parity":
            for mask in call("GET", "/api/masks").get("masks", []):
                if mask.get("folder") == folder["id"]:
                    call("DELETE", f"/api/masks/{mask['id']}")
            call("DELETE", f"/api/folders/{folder['id']}")
    try:
        tool("object_delete", name="ParityBase")
    except SystemExit:
        pass  # not there


def browser():
    if "--browser" in sys.argv:
        return sys.argv[sys.argv.index("--browser") + 1]
    found = []
    for root in (os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), os.environ.get("ProgramFiles", r"C:\Program Files"),
                 os.environ.get("LOCALAPPDATA", "")):
        found += glob.glob(os.path.join(root, "Microsoft", "Edge*", "**", "msedge.exe"), recursive=True)
        found += glob.glob(os.path.join(root, "Google", "Chrome", "**", "chrome.exe"), recursive=True)
    if not found:
        raise SystemExit("No Edge or Chrome found: pass --browser PATH")
    return sorted(found)[-1]


def run_viewer(url, run):
    """open the viewer in a headless browser with a profile of its own and wait for its report at the server.
    (Edge hands the work to a helper process at once, so its own output is lost: the viewer posts the report.)
    Afterwards every browser process of that profile ends."""
    profile = tempfile.mkdtemp(prefix="chisel-parity-")
    cmd = [browser(), "--headless=new", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-first-run",
           "--disable-extensions", f"--user-data-dir={profile}", url]
    preflight = "--preflight" in sys.argv
    if preflight:
        cmd[-1:] = ["--remote-debugging-port=0", "about:blank"]
    subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    report = None
    try:
        if preflight:
            helper = os.path.join(os.path.dirname(__file__), "viewer_preflight.cjs")
            subprocess.run(["node", helper, profile, url], check=True, timeout=55)
        for _ in range(360):
            got = call("GET", "/api/check/parity")
            if got and got.get("run") == run:
                report = got
                break
            time.sleep(0.5)
    finally:
        name = os.path.basename(profile)
        if os.name == "nt":
            subprocess.run(["powershell", "-NoProfile", "-Command",
                            "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match '" + name + "' } | "
                            "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"],
                           capture_output=True)
        else:
            subprocess.run(["pkill", "-f", name], capture_output=True)
        time.sleep(1)
        shutil.rmtree(profile, ignore_errors=True)
    return report


def grid(x0, z0, cols, rows, size, bend=0.0, y=-0.2):
    """a net in front of the base object (Blender coordinates), every second point pushed out by `bend` (bent quads)"""
    verts = [[x0 + i * size, y - (bend if (i + j) % 2 else 0.0), z0 + j * size] for j in range(rows + 1) for i in range(cols + 1)]
    faces = [[j * (cols + 1) + i, j * (cols + 1) + i + 1, (j + 1) * (cols + 1) + i + 1, (j + 1) * (cols + 1) + i]
             for j in range(rows) for i in range(cols)]
    return verts, faces


def fixtures():
    out = []
    v, f = grid(-0.35, 0.05, 3, 2, 0.06, bend=0.012)  # bent quads
    out.append(("bent quads", v, f, None, False))
    # a quad whose corners 1 and 3 lie on the same side of 0-2: Blender splits it along 1-3
    out.append(("flipped split", [[-0.15, -0.2, 0.05], [-0.05, -0.2, 0.05], [-0.05, -0.2, 0.15], [-0.08, -0.205, 0.08]], [[0, 1, 2, 3]], None, False))
    # n-gons as a loop cut limited to marked faces leaves them: 3 and 5 points on one edge, plus a triangle
    pts = [[0.0, -0.2, 0.05], [0.12, -0.2, 0.05], [0.12, -0.21, 0.15], [0.0, -0.2, 0.15]]
    top = [[0.12 - 0.12 * k / 4, -0.2 - 0.004 * (k % 2), 0.15] for k in (1, 2, 3)]  # 3 points on edge 2-3, slightly bent
    out.append(("ngon 7", pts + top, [[0, 1, 2, 4, 5, 6, 3]], None, False))
    pts2 = [[0.15, -0.2, 0.05], [0.3, -0.2, 0.05], [0.3, -0.2, 0.15], [0.15, -0.2, 0.15]]
    side = [[0.3, -0.2 - 0.003 * (k % 2), 0.05 + 0.1 * k / 6] for k in range(1, 6)]
    out.append(("ngon 9 + tri", pts2 + side + [[0.36, -0.2, 0.1]], [[0, 1, 4, 5, 6, 7, 8, 2, 3], [1, 9, 4]], None, False))
    # bent, partly dented n-gons with 5 to 12 corners (fixed seed): Blender's polyfill decides how they look
    rnd = random.Random(7)
    verts, faces = [], []
    for k in range(8):
        n = 5 + k if k < 8 else 12
        cx, cz = -0.3 + (k % 4) * 0.08, 0.36 + (k // 4) * 0.08
        ring = []
        for i in range(n):
            a = 2 * math.pi * i / n
            r = 0.03 * (0.55 if (k % 2 and i % 3 == 1) else rnd.uniform(0.85, 1.0))  # every third point dented
            ring.append(len(verts))
            verts.append([cx + r * math.cos(a), -0.2 - rnd.uniform(0, 0.006), cz + r * math.sin(a)])
        faces.append(ring)
    out.append(("ngon mix", verts, faces, None, False))
    # a mirrored mask across X = 0
    v, f = grid(-0.09, 0.2, 3, 1, 0.06)
    for k in (5, 6):  # the two inner top points pushed out alike: bent, and still a mirror image
        v[k][1] -= 0.008
    mir = [(r * 4) + (3 - c) for r in range(2) for c in range(4)]
    out.append(("mirrored", v, f, mir, True))
    # two masks sharing an edge (their common border)
    a, fa = grid(-0.35, 0.22, 2, 1, 0.05)
    b = [a[2], [a[2][0] + 0.05, a[2][1], a[2][2]], [a[5][0] + 0.05, a[5][1], a[5][2]], a[5]]
    out.append(("shared A", a, fa, None, False))
    out.append(("shared B", b, [[0, 1, 2, 3]], None, False))
    return out


def main():
    with urllib.request.urlopen(BASE + "/health", timeout=10) as r:
        if json.load(r).get("mode") == "gui":
            raise SystemExit(f"{BASE} is a Blender with its window open (real work): use a headless test server.")
    leftovers()  # an earlier run with --keep
    tool("object_add", kind="cube", name="ParityBase", size=0.8, location=[0, 0.2, 0.4])
    folder = call("POST", "/api/folders", {"name": "Parity", "origin": [0, 0, 0]})["id"]
    made = []
    try:
        for name, verts, faces, mir, mirror in fixtures():
            made.append(call("POST", "/api/masks", {"folder": folder, "name": name, "color": "#E5534B", "verts": verts, "faces": faces,
                                                    "mir": mir, "mirror": mirror})["id"])
        run = uuid.uuid4().hex[:12]
        report = run_viewer(f"{BASE}/viewer/?check=parity&tol={TOL}&run={run}", run)
        if report is None:
            raise SystemExit("The viewer sent no report within 3 minutes.")
    finally:
        if "--keep" not in sys.argv:
            for mid in made:
                call("DELETE", f"/api/masks/{mid}")
            call("DELETE", f"/api/folders/{folder}")
            tool("object_delete", name="ParityBase")
    if "error" in report:
        raise SystemExit(f"FAIL: {report['error']}")
    keys = ["pointsMm", "fillToBlenderMm", "blenderToFillMm", "wireToBlenderMm", "blenderToWireMm"]
    print(f"tolerance {report['tolMm']} mm")
    for m in report["masks"]:
        vals = "  ".join(f"{k} {m.get(k, float('nan')):.6f}" for k in keys)
        print(f"[{'ok' if m.get('ok') else 'FAIL'}] {m.get('name', m['id'])}: {vals}  sameFaces {m.get('sameFaces')}"
              f"  sameTriangles {m.get('sameTriangles')}  ngons {m.get('ngons')}  modifiers {m.get('modifiers')}")
    print("PARITY OK" if report["ok"] else "PARITY FAIL")
    sys.exit(0 if report["ok"] else 1)


if __name__ == "__main__":
    main()
