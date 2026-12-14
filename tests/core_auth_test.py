# SPDX-License-Identifier: AGPL-3.0-or-later
"""Check credential persistence and HTTP authentication in a scratch profile."""
import http.client
import json
import os
import pathlib
import stat
import subprocess
import sys
import tempfile
import types
from urllib.parse import parse_qs, urlsplit

addon = pathlib.Path(sys.argv[1]).resolve()
package = types.ModuleType("chisel_mcp")
package.__path__ = [str(addon)]
sys.modules[package.__name__] = package

with tempfile.TemporaryDirectory(prefix="chisel-auth-check-") as tmp:
    root = pathlib.Path(tmp)
    # The server and HTTP handler are real. Blender's profile resolver alone is substituted.
    sys.modules["bpy"] = types.SimpleNamespace(utils=types.SimpleNamespace(user_resource=lambda kind: str(root / "config")))
    from chisel_mcp import local_auth
    from chisel_mcp.server import App, SERVER_VERSION

    path = local_auth.token_path()
    app = lambda **kwargs: App(project_root=root / "projects" / "Core-Auth", port=0,
                               resume_last=False, **kwargs)
    server = app().start()
    server.port = server.httpd.server_address[1]
    origin = server.url

    def req(path, method="GET", payload=None, **headers):
        c = http.client.HTTPConnection("127.0.0.1", server.port, timeout=5)
        try:
            c.request(method, path, json.dumps(payload) if payload is not None else None,
                      {"Content-Type": "application/json", **headers})
            r = c.getresponse()
            body = r.read()
            return r.status, r.getheader("Set-Cookie"), json.loads(body) if body else None
        finally:
            c.close()

    try:
        created = path.read_text().strip()
        assert created and server.token == created and len(created) >= 32
        if os.name == "posix":
            assert stat.S_IMODE(path.stat().st_mode) == 0o600
        ping = {"jsonrpc": "2.0", "id": 1, "method": "ping"}
        assert req("/mcp", "POST", ping)[0] == 401
        assert req("/mcp", "POST", ping, Authorization="Bearer incorrect-test-token")[0] == 401
        assert req("/mcp", "POST", ping, Authorization=f"Bearer {created}")[0] == 200
        assert req("/api/viewer/session")[0] == 401
        assert urlsplit(server.viewer_url()).query == ""
        launch = parse_qs(urlsplit(server.viewer_launch_url()).fragment)["launch"][0]
        assert launch != created
        status, cookie, _ = req("/api/viewer/session", "POST", {"launch": launch}, Origin=origin)
        assert status == 204 and "HttpOnly" in cookie and "SameSite=Strict" in cookie and created not in cookie
        header = cookie.split(";", 1)[0]
        assert req("/api/viewer/session", Cookie=header)[0] == 204
        assert req("/api/start", Cookie=header)[0] == 200
        assert req("/api/viewer/session", "POST", {"launch": launch}, Origin=origin)[0] == 401
        assert req("/mcp", "POST", ping, Cookie=header)[0] == 401
        messages = [{"jsonrpc": "2.0", "id": 2, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}},
                    {"jsonrpc": "2.0", "id": 3, "method": "tools/list"}]
        reply = subprocess.check_output(
            [sys.executable, "-I", "-B", str(addon / "bridge/chisel_stdio.py"),
             origin + "/mcp", "--token-file", str(path)],
            env={**os.environ, "CHISEL_TOKEN": ""},
            input="\n".join(map(json.dumps, messages)) + "\n", text=True, timeout=10)
        init, listing = [json.loads(line)["result"] for line in reply.splitlines()]
        assert init["serverInfo"]["version"] == SERVER_VERSION
        assert len(listing["tools"]) == 60
    finally:
        server.stop()

    server = app().start()
    server.port = server.httpd.server_address[1]
    try:
        assert server.token == created
        assert req("/mcp", "POST", ping, Authorization=f"Bearer {created}")[0] == 200
        assert req("/api/viewer/session", Cookie=header)[0] == 401
    finally:
        server.stop()

    prior = "test-only-existing-preference"
    server = app(token=prior).start()
    try:
        assert server.token == prior and path.read_text().strip() == prior
    finally:
        server.stop()
    path.write_text("")
    server = app(token="").start()
    try:
        assert server.token and server.token not in (created, prior)
    finally:
        server.stop()
    path.unlink()
    path.mkdir()
    server = app()
    try:
        server.start()
    except RuntimeError:
        assert server.httpd is None
    else:
        server.stop()
        raise AssertionError("Server started without a usable token file.")
print("CORE HTTP OK: 401 / 401 / 200, Viewer 204 and metadata 200, bridge 60, restart, upgrade, empty and fail closed")
