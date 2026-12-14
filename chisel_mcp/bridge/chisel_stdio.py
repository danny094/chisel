# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""stdio <-> HTTP bridge for MCP clients that only speak stdio.

    python chisel_stdio.py [http://127.0.0.1:8765/mcp] [--token-file PATH]

Reads newline-delimited JSON-RPC from stdin, forwards each message to the
running Chisel server and writes the replies to stdout. Standard library only;
Blender's bundled Python works too.
"""

import json
import os
import sys
from pathlib import Path
import urllib.error
import urllib.request

args = sys.argv[1:]
URL = next((a for a in args if a.startswith("http")), os.environ.get("CHISEL_URL", "http://127.0.0.1:8765/mcp"))
TOKEN = args[args.index("--token") + 1] if "--token" in args else os.environ.get("CHISEL_TOKEN", "")
token_file = args[args.index("--token-file") + 1] if "--token-file" in args else os.environ.get("CHISEL_TOKEN_FILE")
if not TOKEN and token_file:
    try:
        TOKEN = Path(token_file).expanduser().read_text(encoding="ascii").strip()
    except (OSError, ValueError):
        sys.exit("Cannot read the private Chisel token file.")
session = None


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


opener = urllib.request.build_opener(NoRedirect())


def forward(raw):
    global session
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
    if TOKEN:
        headers["Authorization"] = "Bearer " + TOKEN
    if session:
        headers["Mcp-Session-Id"] = session
    request = urllib.request.Request(URL, data=raw.encode("utf-8"), headers=headers, method="POST")
    with opener.open(request, timeout=900) as response:
        session = response.headers.get("Mcp-Session-Id") or session
        body = response.read().decode("utf-8")
    return body


def error_reply(message, msg_id):
    return json.dumps({"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32000, "message": message}})


for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        msg_id = json.loads(line).get("id")
    except (ValueError, AttributeError):
        msg_id = None
    try:
        body = forward(line)
    except urllib.error.HTTPError as error:
        body = error_reply(f"Chisel server answered HTTP {error.code}", msg_id) if msg_id is not None else ""
    except (urllib.error.URLError, OSError) as error:
        body = error_reply(f"Chisel server not reachable at {URL}: {error}", msg_id) if msg_id is not None else ""
    if body:
        sys.stdout.write(body.strip() + "\n")
        sys.stdout.flush()
