# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Call Chisel tools over REST (no MCP client needed). Standard library only.

  chisel.py tools                                  list tools
  chisel.py call <tool> '<json args>'              run a tool (args may be @file.json)
  chisel.py call <tool> '<json>' --wait            background=true, then poll job_wait until done
  chisel.py call render_preview '{}' --image out.png   save returned image
  chisel.py docs                                   print the agent reference (llms.txt)

Server: --url http://127.0.0.1:8765 or env CHISEL_URL; token: --token or env CHISEL_TOKEN.
"""

import base64
import json
import os
import sys

for _stream in (sys.stdout, sys.stderr):  # Windows consoles default to cp1252
    try:
        _stream.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
import time
import urllib.error
import urllib.request


def option(name, default=None):
    if name in sys.argv:
        i = sys.argv.index(name)
        value = sys.argv[i + 1] if i + 1 < len(sys.argv) else default
        del sys.argv[i:i + 2]
        return value
    return default


def flag(name):
    if name in sys.argv:
        sys.argv.remove(name)
        return True
    return False


URL = option("--url", os.environ.get("CHISEL_URL", "http://127.0.0.1:8765")).rstrip("/")
TOKEN = option("--token", os.environ.get("CHISEL_TOKEN", ""))
IMAGE = option("--image")
WAIT = flag("--wait")


def request(method, path, body=None, raw=False):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"}
    if TOKEN:
        headers["Authorization"] = "Bearer " + TOKEN
    req = urllib.request.Request(URL + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=900) as res:
            payload = res.read()
    except urllib.error.URLError as error:
        sys.exit(f"Chisel not reachable at {URL}: {error}. Is Blender running with the Chisel server started?")
    return payload.decode("utf-8") if raw else json.loads(payload)


def call(tool, args):
    result = request("POST", f"/api/tools/{tool}", args)
    for part in result.get("content", []):
        if part.get("type") == "image" and IMAGE:
            with open(IMAGE, "wb") as fh:
                fh.write(base64.b64decode(part["data"]))
            print(f"image saved: {IMAGE}", file=sys.stderr)
    return result


def show(result):
    data = result.get("structuredContent")
    if data is None:
        data = "\n".join(p.get("text", "") for p in result.get("content", []) if p.get("type") == "text")
    print(json.dumps(data, ensure_ascii=False, indent=1) if not isinstance(data, str) else data)
    return 1 if result.get("isError") else 0


def main():
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print(__doc__)
        return 0
    command = sys.argv[1]
    if command == "tools":
        for tool in request("GET", "/api/tools")["tools"]:
            print(f"{tool['name']:20} {tool['description'][:100]}")
        return 0
    if command == "docs":
        print(request("GET", "/llms.txt", raw=True))
        return 0
    if command == "call" and len(sys.argv) >= 3:
        text = sys.argv[3] if len(sys.argv) > 3 else "{}"
        if text.startswith("@"):
            with open(text[1:], encoding="utf-8") as fh:
                text = fh.read()
        args = json.loads(text)
        if WAIT:
            args["background"] = True
        result = call(sys.argv[2], args)
        job = (result.get("structuredContent") or {}).get("job_id") if WAIT else None
        while job:
            state = call("job_wait", {"job_id": job, "seconds": 45})
            status = (state.get("structuredContent") or {}).get("status")
            if status not in ("queued", "running"):
                return show(state)
            print(f"... {status} {state['structuredContent'].get('message', '')}", file=sys.stderr)
            time.sleep(0.2)
        return show(result)
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main())
