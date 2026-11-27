# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Is Chisel up, and what state is the project in? Run this before starting work.

  check_server.py [--url http://127.0.0.1:8765]
"""

import json
import os
import sys

for _stream in (sys.stdout, sys.stderr):  # Windows consoles default to cp1252
    try:
        _stream.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
import urllib.error
import urllib.request

URL = (sys.argv[sys.argv.index("--url") + 1] if "--url" in sys.argv
       else os.environ.get("CHISEL_URL", "http://127.0.0.1:8765")).rstrip("/")
TOKEN = os.environ.get("CHISEL_TOKEN", "")


def get(path):
    headers = {"Authorization": "Bearer " + TOKEN} if TOKEN else {}
    with urllib.request.urlopen(urllib.request.Request(URL + path, headers=headers), timeout=10) as res:
        return json.loads(res.read())


try:
    health = get("/health")
except (urllib.error.URLError, OSError) as error:
    print(f"OFFLINE: no Chisel server at {URL} ({error}).")
    print("Ask the user to start it in Blender (N panel > Chisel > Server starten) or run run_headless.py.")
    sys.exit(1)

state = get("/api/state")
versions = state.get("versions", [])
notes = [n for n in state.get("annotations", []) if n.get("status") == "open"]
refs = state.get("references", [])
print(f"ONLINE {health.get('name')} {health.get('version')} at {URL} | mode {health.get('mode')}")
print(f"locked (user editing): {'YES - do not write now' if health.get('locked') else 'no'}")
print(f"project: {state.get('root')}")
print(f"versions: {len(versions)}, active: {state.get('active')}"
      + (f" ('{versions[-1]['label']}')" if versions else ""))
print(f"open annotations: {len(notes)}")
for n in notes[:10]:
    ctx = n.get("context") or {}
    print(f"  {n['id']}: {n['text']}  [{ctx.get('object', '-')}, {ctx.get('where', '-')}]")
print(f"references: {len(refs)}")
for r in refs[:10]:
    print(f"  {r['id']} ({r.get('view') or 'any view'}): {r.get('comment', '')}")
