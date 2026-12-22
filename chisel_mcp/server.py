# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""HTTP server: MCP endpoint (/mcp) for agents, viewer + API (/viewer, /api) for people.

Standard library only, so the add-on installs without extra packages.
MCP uses Streamable HTTP with plain JSON responses (no server-initiated stream).
"""

import hmac
import json
import mimetypes
import os
import queue
import re
import secrets
import threading
import time
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import dispatch, tools
from .mask_rules import checked_rules
from .jobs import JobManager
from .local_auth import VIEWER_SESSION_TTL, ViewerSessions, load_or_create_token, token_path
from .project import (NOTE_ID, VERSION_ID, EventHub, Project, last_current, list_projects, remember_current,
                      safe_project_name)

SERVER_NAME = "chisel-blender"
def _manifest_version():
    """The add-on's version from blender_manifest.toml, so the server never reports an old one."""
    try:
        for line in (Path(__file__).parent / "blender_manifest.toml").read_text(encoding="utf-8").splitlines():
            if line.startswith("version"):
                return line.split("=", 1)[1].strip().strip('"')
    except OSError:
        pass
    return "unknown"


SERVER_VERSION = _manifest_version()
PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1", "[::1]", "host.docker.internal"}
VIEWER_DIR = Path(__file__).parent / "viewer"
MAX_BODY = 18 * 1024 * 1024  # base64 reference images up to 12 MB
# Sculpt sends only moved points (16 bytes each as base64 JSON: ~21); a stroke over a whole 4 M point mesh fits.
SCULPT_MAX_BODY = 96 * 1024 * 1024


class BodyTooLarge(ValueError):
    pass

INSTRUCTIONS = """Chisel controls a live Blender scene. A person watches it in a viewer.
Workflow: scene_inspect -> references_list + annotations_list -> make changes -> mesh_analyze -> render_preview only when shape matters.
Every write tool saves a checkpoint the person can browse; use version_restore to undo.
Projects: one creation = one project. Start something new with project_new(name); project_list / project_open switch; project_open_blend(path) makes the person's own .blend a project. Never build a new object into an unrelated project.
Use `build` to create or change several objects in ONE call with ONE checkpoint; give object_add its dimensions, material and modifiers directly. Few coarse calls beat many small ones.
Colors: use '#RRGGBB' hex. Preview styles: studio (fast), final (EEVEE, true colors), toon (ink outlines).
Shapes: object_add (incl. prism, wedge, pyramid, half_cylinder), profile_extrude (outline -> solid, or lathe), scatter (tiles, stones, details spread on a surface). mesh_from_data only as last resort.
Placement: place_on_surface instead of computing heights. Run check_overlaps before rendering.
Give parts a group and use replace=true, so a part can be rebuilt in one call (group_delete removes a whole group).
Compare with a reference: render_preview compare_reference=<id>, style final, backdrop light.
Sculpting needs resolution: remesh_voxel or subdivide low-poly meshes first.
Local AI models: models_scan(roots) finds generators on disk, models_found lists them; the PERSON binds them in the viewer. Then asset_backends / asset_generate.
Pictures: image_models + image_generate (local Stable Diffusion with LoRAs) make concept art or a clean front view; asset_generate(image_id=...) turns it into 3D.
Slow work (big remesh, imports, generators): pass background=true, then poll job_wait until done.
If a tool answers LOCKED, the person is editing: stop and tell them you are waiting.
The person names and marks parts themself (viewer Full Mode): masks_list gives folders (part names, nested like 'Gesicht/Auge L') and masks (exact areas on the surface). Use them as ground truth; they are read-only for agents (objects marked user_mask in scene_inspect). Game-ready from masks: mask_densify (folder/masks -> one net), then texture_bake on the net (color and details from the original), then file_export. guides_list gives the person's guide lines: the intended edges and contours where the model is washed out; follow them.
Units: meters, Z up, the front of a model faces -Y."""


class App:
    def __init__(self, project_root=None, host="127.0.0.1", port=8765, token=None, allow_python=False,
                 mode="headless", call_timeout=300, backends_dir=None, region=None, api_keys=None,
                 resume_last=True):
        from .backends import Registry
        from .project import default_root

        self.events = EventHub()
        start = Path(project_root) if project_root else default_root()
        self.projects_root = start.parent
        if resume_last:
            last = last_current(self.projects_root)
            if last:
                start = self.projects_root / last
        self.project = Project(start, self.events)
        remember_current(self.projects_root, self.project.name)
        self._switch_lock = threading.Lock()
        default_backends = self.project.root.parent / "backends"
        self.backends = Registry([backends_dir or default_backends, Path(__file__).parent / "example_backends"],
                                 region=region or os.environ.get("CHISEL_REGION"), keys=api_keys)
        self.host, self.port = host, int(port)
        self.token = token or None
        self.viewer_sessions = ViewerSessions()
        self.allow_python = bool(allow_python)
        self.mode = mode
        self.call_timeout = call_timeout
        self.jobs = JobManager(self.events)
        from .imaging import ImageStudio
        self.images = ImageStudio(self)
        from .downloads import Downloads
        self.downloads = Downloads(self)
        try:
            from . import discovery
            discovery.refresh_bound(self.backends.folders[0])
        except Exception as error:  # never block the server start
            print("Chisel: backend refresh failed:", error)
        self.tools = tools.build(self)
        self.tools_by_name = {t.name: t for t in self.tools}
        self.httpd = None
        self.thread = None

    @property
    def url(self):
        return f"http://{self.host}:{self.port}"

    def projects(self):
        return {"current": self.project.name, "root": str(self.projects_root),
                "projects": list_projects(self.projects_root)}

    def switch_project(self, name, create=False):
        """Open another project (or create one) and load its scene into Blender."""
        from . import blender_ops

        name = safe_project_name(name)
        target = self.projects_root / name
        exists = (target / "state.json").is_file()
        if create and exists:
            raise ValueError(f"Project '{name}' already exists. project_open opens it.")
        if not create and not exists:
            raise ValueError(f"Project '{name}' not found. Available: "
                             f"{[p['name'] for p in list_projects(self.projects_root)]}")
        if self.project.user_lock:
            raise ValueError("Leave Full mode first, then switch the project.")
        if any(j["status"] in ("queued", "running") for j in self.jobs.list()):
            raise ValueError("Jobs are still running. Wait for them or use job_cancel.")
        if not self._switch_lock.acquire(blocking=False):
            raise ValueError("A project switch is already running.")
        try:
            if name == self.project.name and not create:
                return {"project": name, "created": False, "unchanged": True}
            old, new = self.project, Project(target, self.events)
            result = dispatch.call(blender_ops.project_switch, old, new, create, timeout=300)
            self.project = new
            remember_current(self.projects_root, name)
        finally:
            self._switch_lock.release()
        self.events.publish("project", {"name": name})
        return result

    # ------------------------------------------------------------ Full Mode (the person edits)
    def enter_full(self):
        project = self.project
        if self.mode == "gui" and project.saved_fp is None:  # what "unchanged" means when leaving
            from .ops.fingerprint import scene_fingerprint
            try:
                project.saved_fp = dispatch.call(scene_fingerprint, timeout=120)
            except Exception as error:
                print("Chisel: fingerprint failed:", error)
        project.set_user_lock(True)

    def leave_full(self):
        """Back to the agent; a step "Edited by you" only when the scene differs from the last step. Returns saved?"""
        project = self.project
        saved = False
        if project.user_lock is not None and self.mode == "gui":
            from . import blender_ops, mask_objects
            from .ops.fingerprint import scene_fingerprint
            # Also covers a reloaded viewer or a project saved by an older build.
            try:
                dispatch.call(mask_objects.sync, project, timeout=60)
            except Exception as error:
                raise ValueError(f"Blender-Synchronisierung fehlgeschlagen. {error}") from error
            try:
                changed = dispatch.call(scene_fingerprint, timeout=120) != project.saved_fp
            except Exception:
                changed = True
            if changed:
                dispatch.call(blender_ops.checkpoint, project, "Edited by you", "user", None, timeout=300)
                saved = True
        project.set_user_lock(False)
        return saved

    def keeping_full(self, fn):
        """Run fn (a project switch) in Full Mode: leave it (saving changes), then enter it again in the project
        that is current afterwards."""
        locked = self.project.user_lock is not None
        if locked:
            self.leave_full()
        try:
            return fn()
        finally:
            if locked:
                self.enter_full()

    def open_blend(self, path, name=None):
        """A .blend of the person's own becomes a new project (the file itself is never written)."""
        from . import blender_ops

        src = Path(str(path or "")).expanduser()
        if src.suffix.lower() != ".blend" or not src.is_file():
            raise ValueError(f"Not a Blender file: {src}")
        base = safe_project_name(name or src.stem)
        name, k = base, 2
        while (self.projects_root / name / "state.json").is_file():
            name, k = f"{base} {k}", k + 1
        if any(j["status"] in ("queued", "running") for j in self.jobs.list()):
            raise ValueError("Jobs are still running. Wait for them or use job_cancel.")
        if not self._switch_lock.acquire(blocking=False):
            raise ValueError("A project switch is already running.")
        try:
            old, new = self.project, Project(self.projects_root / name, self.events)
            result = dispatch.call(blender_ops.project_from_blend, old, new, str(src), timeout=600)
            self.project = new
            remember_current(self.projects_root, name)
        finally:
            self._switch_lock.release()
        self.events.publish("project", {"name": name})
        return result

    # ------------------------------------------------------------ models
    @property
    def models_file(self):
        return self.projects_root / "models_found.json"

    def backends_dir(self):
        return self.backends.folders[0]

    def models_found(self):
        from . import discovery

        data = {"scanned_at": None, "roots": [], "found": []}
        try:
            data = json.loads(self.models_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        data["found"] = discovery.status(data.get("found", []), self.backends)
        data["backends"] = self.backends.listing()
        data["region"] = self.backends.region
        return data

    def models_scan(self, roots, max_depth=7, time_limit=120):
        from . import discovery

        roots = [str(r) for r in (roots or []) if str(r).strip()]
        if not roots:
            raise ValueError("Please give at least one folder or drive, e.g. D:\\")
        missing = [r for r in roots if not Path(r).exists()]
        if missing:
            raise ValueError(f"Not found: {missing}")

        def worker(job):
            result = discovery.scan(roots, int(max_depth), float(time_limit),
                                    progress=lambda p, m: self.jobs.update(job, p, m),
                                    cancel=job.cancel_event.is_set)
            self.models_file.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
            self.events.publish("models", {"found": len(result["found"])})
            return {"found": [{"id": f["id"], "name": f["name"]} for f in result["found"]],
                    "partial": result["partial"], "seconds": result["seconds"],
                    "next": "models_found shows details; the person binds generators in the viewer."}

        job = self.jobs.submit("models_scan", f"Model scan {', '.join(roots)}", worker=worker)
        return {"job_id": job.id, "status": job.status}

    def models_bind(self, model_id):
        from . import discovery

        data = self.models_found()
        item = next((f for f in data["found"] if f["id"] == model_id), None)
        if item is None:
            raise ValueError(f"'{model_id}' is not in the last scan. Scan first.")
        if item["status"] == "blocked":
            raise ValueError(item["reason"])
        result = discovery.bind(item, data["found"], self.backends_dir())
        self.events.publish("models", {"bound": model_id})
        return result

    def models_unbind(self, model_id):
        from . import discovery

        result = discovery.unbind(model_id, self.backends_dir())
        self.events.publish("models", {"unbound": model_id})
        return result

    def viewer_url(self):
        return self.url + "/viewer/"

    def viewer_launch_url(self):
        return self.viewer_url() + "#launch=" + self.viewer_sessions.launch()

    def start(self):
        self.token = load_or_create_token(token_path(), self.token)
        self.viewer_sessions = ViewerSessions()
        handler = type("ChiselHandler", (Handler,), {"app": self})
        self.httpd = ThreadingHTTPServer((self.host, self.port), handler)
        self.httpd.daemon_threads = True
        self.thread = threading.Thread(target=self.httpd.serve_forever, name="chisel-http", daemon=True)
        self.thread.start()
        return self

    def stop(self):
        try:
            self.images.stop()
        except Exception as error:
            print("Chisel: stopping ComfyUI failed:", error)
        if self.httpd:
            self.httpd.shutdown()
            self.httpd.server_close()
            self.httpd = None

    # --------------------------------------------------------------- MCP
    def rpc(self, message):
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            return _rpc_error(None, -32600, "Invalid Request")
        method = message.get("method")
        msg_id = message.get("id")
        params = message.get("params") or {}
        if msg_id is None:  # notification
            return None
        try:
            if method == "initialize":
                wanted = params.get("protocolVersion")
                result = {
                    "protocolVersion": wanted if wanted in PROTOCOLS else PROTOCOLS[0],
                    "capabilities": {"tools": {"listChanged": False}},
                    "serverInfo": {"name": SERVER_NAME, "title": "Chisel for Blender", "version": SERVER_VERSION},
                    "instructions": INSTRUCTIONS,
                }
            elif method == "ping":
                result = {}
            elif method == "tools/list":
                result = {"tools": [t.descriptor() for t in self.tools]}
            elif method == "tools/call":
                result = tools.call(self, params.get("name"), params.get("arguments"))
            elif method == "resources/list":
                result = {"resources": []}
            elif method == "resources/templates/list":
                result = {"resourceTemplates": []}
            elif method == "prompts/list":
                result = {"prompts": []}
            else:
                return _rpc_error(msg_id, -32601, f"Method not found: {method}")
        except Exception as error:  # keep the server alive
            return _rpc_error(msg_id, -32603, f"Internal error: {error}")
        return {"jsonrpc": "2.0", "id": msg_id, "result": result}


def _jsonable(value):
    """numpy scalars/arrays and Blender vectors in tool results."""
    if hasattr(value, "item") and callable(value.item):
        try:
            return value.item()
        except (ValueError, TypeError):
            pass
    if hasattr(value, "tolist"):
        return value.tolist()
    if hasattr(value, "__iter__"):
        return list(value)
    return str(value)


def _describe_schema(schema):
    rows = []
    required = set(schema.get("required", []))
    for key, spec in schema.get("properties", {}).items():
        kind = spec.get("type") or ("color" if "oneOf" in spec else "any")
        if kind == "array" and spec.get("items", {}).get("type") == "number":
            kind = "[x, y, z]" if spec.get("minItems") == 3 else "number[]"
        extra = []
        if "enum" in spec:
            extra.append(" | ".join(str(v) for v in spec["enum"]))
        if "default" in spec:
            extra.append(f"default {json.dumps(spec['default'])}")
        if spec.get("description"):
            extra.append(spec["description"])
        rows.append(f"  - `{key}`{' (required)' if key in required else ''}: {kind}"
                    + (f" — {'; '.join(extra)}" if extra else ""))
    return "\n".join(rows) or "  - no arguments"


def agent_docs(app):
    """Markdown reference generated from the live tool catalog (llms.txt style)."""
    lines = [
        f"# Chisel for Blender ({SERVER_VERSION})",
        "",
        "> Local MCP server that lets AI agents model in a live Blender scene while a person watches in a viewer.",
        "",
        "## Access",
        f"- MCP (Streamable HTTP, JSON responses): `POST {app.url}/mcp`",
        f"- REST: `GET {app.url}/api/tools`, `POST {app.url}/api/tools/<name>` with the arguments as JSON body",
        f"- Viewer for people: `{app.url}/viewer/`",
        f"- Mode: {app.mode}" + (" (Full Mode available)" if app.mode == "gui" else " (no Full Mode)"),
        "",
        "## Working rules",
        *[f"- {line}" for line in INSTRUCTIONS.splitlines()[1:] if line.strip()],
        "",
        "## Tools",
    ]
    for t in app.tools:
        kind = "read" if t.annotations.get("readOnlyHint") else "write"
        flags = [kind] + (["background"] if t.background else []) + (["repeatable"] if t.repeatable else [])
        lines += ["", f"### {t.name} ({', '.join(flags)})", "", t.description, "", _describe_schema(t.schema)]
    return "\n".join(lines) + "\n"


def _rpc_error(msg_id, code, message):
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}


class Handler(BaseHTTPRequestHandler):
    app = None  # set by App.start
    server_version = "ChiselMCP/" + SERVER_VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    # ------------------------------------------------------------ helpers
    def _parsed(self):
        parts = urlsplit(self.path)
        return parts.path, parse_qs(parts.query)

    def _host_ok(self):
        host = self.headers.get("Host", "")
        name = host.rsplit(":", 1)[0] if not host.startswith("[") else host.split("]")[0] + "]"
        return name in LOCAL_HOSTS

    def _origin_ok(self):
        origin = self.headers.get("Origin")
        if not origin or origin == "null":
            return origin != "null"
        return (urlsplit(origin).hostname or "") in LOCAL_HOSTS

    def _auth_ok(self, query):
        token = self.app.token
        if not token:
            return False
        given = ""
        auth = self.headers.get("Authorization", "")
        if auth.lower().startswith("bearer "):
            given = auth[7:].strip()
        given = given or self.headers.get("X-Chisel-Token", "")
        return hmac.compare_digest(given.encode(), token.encode())

    def _viewer_origin_ok(self):
        expected = "http://" + self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        if self.command not in ("GET", "HEAD") and not origin:
            return False
        return (not origin or origin == expected) and self.headers.get("Sec-Fetch-Site", "same-origin") == "same-origin"

    @property
    def _viewer_cookie(self):
        return f"chisel-viewer-{self.app.port}"

    def _viewer_ok(self):
        if not self._viewer_origin_ok():
            return False
        try:
            cookie = SimpleCookie(self.headers.get("Cookie", "")).get(self._viewer_cookie)
        except CookieError:
            return False
        return bool(cookie and self.app.viewer_sessions.allows(cookie.value))

    def _viewer_login(self):
        if not self._viewer_origin_ok():
            return self._error(403, "Viewer origin not allowed")
        try:
            body = self._body()
        except (ValueError, UnicodeDecodeError):
            return self._error(400, "Invalid viewer launch request")
        launch = body.get("launch") if isinstance(body, dict) else None
        session = self.app.viewer_sessions.exchange(launch) if isinstance(launch, str) else None
        if not session:
            return self._error(401, "Open the Viewer again from Blender")
        cookie = f"{self._viewer_cookie}={session}; Path=/api/; HttpOnly; SameSite=Strict; Max-Age={VIEWER_SESSION_TTL}"
        return self._send(204, headers={"Set-Cookie": cookie})

    def _send(self, status, body=b"", content_type="application/json", headers=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False, default=_jsonable).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(status)
        if body or status not in (202, 204):
            self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def _error(self, status, message):
        self._send(status, {"error": message})

    def _body(self, limit=MAX_BODY):
        length = int(self.headers.get("Content-Length") or 0)
        if length > limit:
            raise BodyTooLarge(f"Request too large ({length // 1048576} MB, at most {limit // 1048576} MB)")
        raw = self.rfile.read(length) if length else b""
        return json.loads(raw.decode("utf-8")) if raw else {}

    def _guard(self, query, need_auth=True):
        if not self._host_ok():
            self._error(403, "Host not allowed")
            return False
        if not self._origin_ok():
            self._error(403, "Origin not allowed")
            return False
        if need_auth and not self._auth_ok(query) and not (
                self._parsed()[0].startswith("/api/") and self._viewer_ok()):
            self._error(401, "Missing or wrong token")
            return False
        return True

    # ------------------------------------------------------------- routes
    def do_GET(self):
        path, query = self._parsed()
        if path in ("/", "/viewer"):
            return self._send(302, b"", headers={"Location": "/viewer/" + (
                "?" + urlsplit(self.path).query if urlsplit(self.path).query else "")})
        if path.startswith("/viewer/"):
            if not self._guard(query, need_auth=False):
                return
            return self._static(path[len("/viewer/"):] or "index.html")
        if path == "/mcp":
            return self._send(405, {"error": "Use POST for MCP requests"}, headers={"Allow": "POST"})
        if path == "/health":
            return self._send(200, {"ok": True, "name": SERVER_NAME, "version": SERVER_VERSION,
                                    "mode": self.app.mode, "locked": self.app.project.user_lock is not None})
        if path in ("/llms.txt", "/docs", "/docs/", "/docs/llms.txt", "/docs/tools.md"):
            if not self._guard(query, need_auth=False):
                return
            return self._send(200, agent_docs(self.app), content_type="text/markdown; charset=utf-8")
        if path == "/api/viewer/session":
            if self._guard(query, need_auth=False):
                return self._send(204) if self._viewer_ok() else self._error(401, "Viewer session required")
            return
        if not path.startswith("/api/") or not self._guard(query):
            if not path.startswith("/api/"):
                self._error(404, "Not found")
            return
        if path == "/api/state":
            data = self.app.project.snapshot()
            data.update(mode=self.app.mode, server={"name": SERVER_NAME, "version": SERVER_VERSION,
                                                    "mcp": self.app.url + "/mcp"})
            return self._send(200, data)
        if path == "/api/events":
            return self._events()
        if path == "/api/tools":
            return self._send(200, {"tools": [t.descriptor() for t in self.app.tools]})
        if path == "/api/projects":
            return self._send(200, self.app.projects())
        if path == "/api/folders":
            return self._send(200, {"folders": self.app.project.folders()})
        if path == "/api/masks":
            from . import wire_edges
            try:
                return self._send(200, {"masks": dispatch.call(wire_edges.observe, self.app.project, timeout=30)})
            except Exception as error:
                return self._error(409, str(error))
        if path == "/api/masks/uv":  # the masks unwrapped by Blender (the viewer's UV view), read only
            from . import mask_uv
            ids = [i for i in (query.get("masks", [""])[0] or "").split(",") if re.fullmatch(r"m\d{4}", i)]
            try:
                return self._send(200, dispatch.call(mask_uv.layout, self.app.project, ids or None, timeout=120))
            except Exception as error:
                return self._error(409, str(error))
        match = re.fullmatch(r"/api/exports/([A-Za-z0-9_.-]{1,80})", path)
        if match:  # a file from the project's exports folder, as a download
            file = self.app.project.exports_dir / match.group(1)
            if match.group(1).startswith(".") or not file.is_file():
                return self._error(404, "Not found")
            kind = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
            return self._send(200, file.read_bytes(), content_type=kind,
                              headers={"Content-Disposition": f'attachment; filename="{file.name}"'})
        if path == "/api/check/parity":  # the last report of the viewer's ?check=parity (tests/mask_parity_test.py)
            return self._send(200, getattr(self.app, "parity_report", None) or {})
        if path == "/api/masks/blender":  # the mask objects as Blender has them (reference for the viewer, read only)
            from . import mask_objects
            try:
                return self._send(200, {"masks": dispatch.call(mask_objects.geometry, timeout=30)})
            except Exception as error:
                return self._error(409, str(error))
        if path.startswith("/api/guides"):
            from . import guides
            if guides.route(self, "GET", path):
                return
        if path.startswith("/api/sculpt/"):
            from . import sculpt_routes
            if sculpt_routes.route(self, "GET", path, query):
                return
        if path.startswith("/api/start"):  # the viewer's start screen: projects, archive, linked Blender folders
            from . import start_routes
            if start_routes.route(self, "GET", path, query):
                return
        if path == "/api/files/blend":  # the viewer's file chooser: folders and .blend files only
            from .filepick import browse
            folder = (query.get("dir") or [None])[0]
            return self._send(200, browse(self.app.projects_root, folder))
        if path == "/api/models":
            return self._send(200, self.app.models_found())
        if path == "/api/analyze":
            from . import blender_ops
            try:
                result = dispatch.call(blender_ops.mesh_analyze, timeout=120)
            except Exception as error:
                return self._error(409, str(error))
            return self._send(200, result)
        if path == "/api/parts":
            from . import marking
            try:
                result = dispatch.call(marking.state, query.get("object", [None])[0], timeout=120)
            except Exception as error:
                return self._error(409, str(error))
            return self._send(200, result)
        if path == "/api/downloads":
            return self._send(200, self.app.downloads.listing())
        if path == "/api/images":
            return self._send(200, dict(self.app.images.status(), history=self.app.images.history(),
                                        settings=self.app.images.settings()))
        match = re.fullmatch(r"/api/images/(i\d{4})\.png", path)
        if match:
            file = self.app.images.image_file(match.group(1))
            if file is None:
                return self._error(404, "Not found")
            # numbers count per project and come back after a delete: only an address with the version (?v=, the
            # viewer adds the creation time) may stay in the browser cache; a bare one is checked every time
            cache = "private, max-age=31536000, immutable" if query.get("v") else "no-cache"
            return self._send(200, file.read_bytes(), content_type="image/png",
                              headers={"Cache-Control": cache})
        match = re.fullmatch(r"/api/references/(r\d{4})/parts\.png", path)
        if match:  # the picture tinted by its marked parts
            from . import refparts_store
            file = refparts_store.overlay_file(self.app.project, match.group(1))
            if file is None:
                return self._error(404, "Not found")
            return self._send(200, file.read_bytes(), content_type="image/png")
        match = re.fullmatch(r"/api/references/(r\d{4})\.png", path)
        if match:
            project = self.app.project
            if "scope" in query and query["scope"][0] != project.reference_scope:
                return self._error(409, "Project changed")
            file = project.reference_file(match.group(1))
            if file is None:
                return self._error(404, "Not found")
            return self._send(200, file.read_bytes(), content_type="image/png",
                              headers={"Cache-Control": "private, max-age=300"})
        match = re.fullmatch(r"/api/versions/(v\d{4})/(model\.glb|thumb\.png)", path)
        if match:
            project = self.app.project
            if "scope" in query and query["scope"][0] != project.reference_scope:
                return self._error(409, "Project changed")
            vid, name = match.groups()
            if name == "model.glb" and query.get("view") == ["edit"] and (project.version(vid) or {}).get("preview_masks"):
                name = "edit.glb"
            file = project.version_file(vid, name)
            if file is None:
                return self._error(404, "Not found")
            kind = "model/gltf-binary" if file.suffix == ".glb" else "image/png"
            return self._send(200, file.read_bytes(), content_type=kind,
                              headers={"Cache-Control": "private, max-age=31536000, immutable"})
        self._error(404, "Not found")

    def do_POST(self):
        path, query = self._parsed()
        if path == "/api/viewer/session":
            if self._guard(query, need_auth=False):
                return self._viewer_login()
            return
        if not self._guard(query):
            return
        try:
            body = self._body(SCULPT_MAX_BODY if path.startswith("/api/sculpt/") else
                              5 * MAX_BODY if path == "/api/references/layout" else MAX_BODY)
        except BodyTooLarge as error:
            return self._error(413, str(error))
        except (ValueError, UnicodeDecodeError):
            return self._send(400, _rpc_error(None, -32700, "Parse error") if path == "/mcp" else {"error": "Bad JSON"})
        if path == "/mcp":
            return self._mcp(body)
        if path == "/api/masks/uv/export":  # the unwrapped masks as a file + the UV layout, to the exports folder
            from . import mask_uv
            ids = body.get("masks") if isinstance(body, dict) else None
            ids = [i for i in ids if isinstance(i, str) and re.fullmatch(r"m\d{4}", i)] if isinstance(ids, list) else None
            try:
                return self._send(200, dispatch.call(mask_uv.export, self.app.project, ids or None,
                                                     (body or {}).get("format", "glb"), timeout=300))
            except Exception as error:
                return self._error(409, str(error))
        if path == "/api/check/parity":  # the viewer reports its drawing-vs-Blender check; kept in memory only
            if not isinstance(body, dict) or len(json.dumps(body)) > 2_000_000:
                return self._error(400, "Body must be a JSON object (the report)")
            self.app.parity_report = body
            return self._send(200, {"ok": True})
        match = re.fullmatch(r"/api/tools/([a-z_]+)", path)
        if match:
            if match.group(1) not in self.app.tools_by_name:
                return self._error(404, f"Unknown tool '{match.group(1)}'")
            if not isinstance(body, dict):
                return self._error(400, "Body must be a JSON object with the tool arguments")
            return self._send(200, tools.call(self.app, match.group(1), body))
        if path in ("/api/models/scan", "/api/models/bind"):
            try:
                if path.endswith("scan"):
                    result = self.app.models_scan(body.get("roots"), body.get("max_depth", 7))
                else:
                    result = self.app.models_bind(body.get("id"))
            except ValueError as error:
                return self._error(409, str(error))
            except Exception as error:
                return self._error(500, f"Fehlgeschlagen: {error}")
            return self._send(200, result)
        if path == "/api/projects/open-blend":  # the person's own .blend as a new project (viewer's file chooser)
            chosen = body.get("path")
            if not chosen:
                return self._error(400, "path fehlt")
            try:
                result = self.app.keeping_full(lambda: self.app.open_blend(chosen, body.get("name")))
                from .filepick import remember
                remember(self.app.projects_root, Path(chosen).parent)
            except ValueError as error:
                return self._error(409, str(error))
            except Exception as error:
                return self._error(500, f"Öffnen fehlgeschlagen: {error}")
            return self._send(201, result)
        if path in ("/api/projects", "/api/projects/open"):
            try:
                result = self.app.keeping_full(
                    lambda: self.app.switch_project(body.get("name"), create=path == "/api/projects"))
            except ValueError as error:
                return self._error(409, str(error))
            except Exception as error:
                return self._error(500, f"Projektwechsel fehlgeschlagen: {error}")
            return self._send(201 if path == "/api/projects" else 200, result)
        if path.startswith("/api/images"):
            return self._images_post(path, body)
        if path.startswith("/api/guides"):  # the person's guide lines (Full Mode), global per project
            from . import guides
            if guides.route(self, "POST", path, body):
                return
        if path.startswith("/api/start"):
            from . import start_routes
            if start_routes.route(self, "POST", path, None, body):
                return
        if path == "/api/rig":
            from . import rig_studio
            return rig_studio.route(self, body)
        if path.startswith("/api/sculpt/"):  # Sculpt mode: the brushes run in the viewer, Blender gets the result
            from . import sculpt_routes
            if sculpt_routes.route(self, "POST", path, None, body):
                return
        if path in ("/api/downloads", "/api/downloads/cancel", "/api/setup/open"):
            return self._downloads_post(path, body)
        project = self.app.project
        if path in ("/api/folders", "/api/masks") and "scope" in body and body["scope"] != project.reference_scope:
            return self._error(409, "Project changed")
        if path == "/api/references/layout":
            from . import reference_layout
            try:
                result = reference_layout.commit(self.app, body)
            except ValueError as error:
                return self._error(400, str(error))
            except RuntimeError as error:
                return self._error(409, str(error))
            except Exception:
                return self._error(500, "Could not save reference images")
            return self._send(200, result)
        if path == "/api/references":
            from . import references
            try:
                raw = references.decode(body.get("data"))
                ref = references.add(self.app, raw, body.get("comment"), body.get("view"), body.get("object"))
            except ValueError as error:
                return self._error(400, str(error))
            except Exception as error:
                return self._error(500, f"Could not process the picture: {error}")
            return self._send(201, ref)
        match = re.fullmatch(r"/api/references/(r\d{4})/parts", path)
        if match:  # the person corrects the parts marked in the picture
            from . import refparts_store
            try:
                if body.get("clear"):
                    return self._send(200, refparts_store.clear(self.app, match.group(1)))
                result, _ = refparts_store.store(self.app, match.group(1), body.get("views") or [],
                                                 body.get("parts") or [], body.get("kind"), author="user")
            except ValueError as error:
                return self._error(400, str(error))
            return self._send(200, refparts_store.summary(result, outlines=True))
        match = re.fullmatch(r"/api/references/(r\d{4})", path)
        if match:
            from . import references
            try:
                ref = references.update(self.app, match.group(1), body.get("comment"),
                                        body["view"] if "view" in body else "__keep__")
            except ValueError as error:
                return self._error(400, str(error))
            return self._send(200, ref) if ref else self._error(404, "Not found")
        if path == "/api/folders":  # the person's own folders (Full Mode); allowed while the agent is paused
            try:
                folder = project.add_folder(body.get("name"), body.get("origin"), body.get("parent"))
            except ValueError as error:
                return self._error(400, str(error))
            return self._send(201, self._with_sync(folder))
        match = re.fullmatch(r"/api/folders/(f\d{4})/rename", path)
        if match:
            try:
                folder = project.rename_folder(match.group(1), body.get("name"))
            except ValueError as error:
                return self._error(400, str(error))
            return self._send(200, self._with_sync(folder)) if folder else self._error(404, "Not found")
        if path == "/api/masks":  # the person's mask nets (Full Mode part 2), mirrored into Blender at once
            try:
                mask = project.add_mask(body.get("folder"), body.get("name"), body.get("color"), body.get("verts"),
                                        body.get("faces"), body.get("mir"), body.get("mirror", False),
                                        body.get("rigid"), body.get("planes"), body.get("cut_verts"), body.get("form_rules"),
                                        body.get("modifiers"), body.get("smooth"), body.get("space") is True,
                                        body.get("face_groups"), body.get("object_origin"), body.get("object_rotation"), body.get("wires"))
            except ValueError as error:
                return self._error(400, str(error))
            return self._send(201, self._with_sync(mask))
        if path == "/api/masks/starter/undo":
            if body.get("project") != project.name:
                return self._error(409, "Project changed")
            try:
                result = project.undo_starter(body.get("folder"), body.get("mask"), body.get("revision"))
            except ValueError as error:
                return self._error(409, str(error))
            return self._send(200, self._with_sync(result))
        if path == "/api/masks/preset":
            from .mask_preset import replace_patch
            try:
                result = replace_patch(project, body)
            except (ValueError, TypeError, OverflowError) as error:
                return self._error(409, str(error))
            except OSError:
                return self._error(500, "Could not save the preset.")
            return self._send(200, self._with_sync(result))
        if path == "/api/masks/join/undo":
            if not isinstance(body, dict) or not all(isinstance(body.get(k), str) for k in ("target", "revision")):
                return self._error(400, "Expected a target and join revision.")
            try:
                result = project.undo_join(body["target"], body["revision"])
            except ValueError as error:
                return self._error(409, str(error))
            except OSError:
                return self._error(500, "Could not restore the joined masks.")
            return self._send(200, self._with_sync(result))
        if path == "/api/masks/join":
            if not isinstance(body, dict):
                return self._error(400, "Expected a JSON object.")
            target, revisions, changes = (body.get(k) for k in ("target", "revisions", "changes"))
            if (not isinstance(target, str) or not isinstance(revisions, dict) or
                    not isinstance(changes, dict) or
                    not all(isinstance(stamp, str) for stamp in revisions.values())):
                return self._error(400, "Expected a target, mask revisions and geometry.")
            if not isinstance(changes.get("verts"), list) or not isinstance(changes.get("faces"), list):
                return self._error(400, "Expected joined geometry.")
            try:
                result = project.update_mask(target, changes, join_revisions=revisions)
            except ValueError as error:
                return self._error(409, str(error))
            except OSError:
                return self._error(500, "Could not save the joined masks.")
            return self._send(200, self._with_sync(result)) if result else self._error(404, "Mask not found.")
        if path == "/api/masks/auto-merge":
            from . import mask_automerge
            try:
                return self._send(200, dispatch.call(mask_automerge.plan, project, body, timeout=15))
            except Exception as error:
                return self._error(409, str(error))
        if path == "/api/masks/mirror":
            from . import mask_mirror
            if not isinstance(body, dict):
                return self._error(400, "mirror_stale")
            try:
                result = dispatch.call(mask_mirror.evaluate, project, body, timeout=30)
            except ValueError as error:
                return self._error(400, str(error))
            return self._send(200, self._with_sync(result) if "accept" in body else result)
        if path == "/api/masks/bevel":  # bevel modifiers by Blender (preview / Anwenden); stores nothing
            from . import mask_bevel
            try:
                verts, faces, mir = project._check_net(body.get("verts"), body.get("faces"), body.get("mir"))
                rigid, planes = project._check_rigid(body.get("rigid"), body.get("planes"), len(verts))
                mask = {"verts": verts, "faces": faces, "mir": mir, "mirror": bool(body.get("mirror")),
                        "rigid": rigid, "planes": planes, "form_rules": checked_rules(body.get("form_rules"), faces),
                        "cut_verts": project._cut_vertices(body.get("cut_verts"), len(verts)),
                        "modifiers": mask_bevel.checked_modifiers(body.get("modifiers"), faces) or []}
                from .face_groups import checked_groups
                mask["face_groups"] = checked_groups(body.get("face_groups"), faces)
                only = body.get("only")
                if only is not None and not (type(only) is int and 0 <= only < len(mask["modifiers"])):
                    raise ValueError("only: the index of one modifier")
                result = dispatch.call(mask_bevel.bevel_cage, mask, only, only is None, timeout=30)
                # Show the coordinates the mask format can store on Apply.
                result["verts"], _, _ = project._check_net(result["verts"], result["faces"], result["mir"])
                result["collapsed_faces"] = mask_bevel.collapsed_faces(mask, result)
            except ValueError as error:
                return self._error(400, str(error))
            return self._send(200, result)
        match = re.fullmatch(r"/api/masks(?:/(m\d{4}))?/densify", path)
        if match:  # the person makes a mesh from a mask (Full Mode): no checkpoint here, "Fertig" makes one
            from . import mask_mesh
            ids = match.group(1) or body.get("masks")  # several chosen masks (Object Mode): one welded net
            if not ids or not (isinstance(ids, str) or all(isinstance(i, str) and re.fullmatch(r"m\d{4}", i) for i in ids)):
                return self._error(400, "masks: a list of mask ids")
            try:
                result = dispatch.call(mask_mesh.densify, project, ids, body.get("edge_mm"),
                                       body.get("cuts"), body.get("smooth", 3), timeout=120)
            except ValueError as error:
                return self._error(400, str(error))
            except Exception as error:
                return self._error(409, str(error))
            return self._send(200, result)
        match = re.fullmatch(r"/api/masks/(m\d{4})", path)
        if match:
            if not isinstance(body, dict):
                return self._error(400, "Body must be a JSON object")
            try:
                # A metadata-only response must never upgrade a stale editor's geometry revision.
                revision = self.headers.get("X-Chisel-Mask-Revision")
                if not revision:
                    return self._error(428, "Mask revision changed. Reload the masks before saving.")
                mask = project.update_mask(match.group(1), body, expected_revision=revision)
            except ValueError as error:
                return self._error(400, str(error))
            if mask and body.keys() == {"modifiers"}:
                return self._send(200, mask)
            if mask and "face_groups" in body and body.keys() <= {"face_groups", "edit_guard"}:
                return self._send(200, self._with_sync(mask, (mask["id"], revision, mask["changed"])))
            return self._send(200, self._with_sync(mask)) if mask else self._error(404, "Not found")
        if path == "/api/annotations":
            text = str(body.get("text", "")).strip()
            if not text:
                return self._error(400, "Text missing")
            point = body.get("point")
            if point is not None and (not isinstance(point, list) or len(point) != 3):
                return self._error(400, "point must be [x, y, z]")
            from . import blender_ops
            try:
                context = dispatch.call(blender_ops.describe_point, point, timeout=30) if point else {}
            except Exception:
                context = {}
            return self._send(201, project.add_annotation(text, point, body.get("version"), context))
        match = re.fullmatch(r"/api/annotations/(n\d{4})/resolve", path)
        if match:
            note = project.resolve_annotation(match.group(1), body.get("note"))
            return self._send(200, note) if note else self._error(404, "Not found")
        if path in ("/api/parts/stroke", "/api/parts/undo", "/api/parts/finish", "/api/parts/label"):
            from . import marking
            if project.user_lock:
                return self._error(409, "Erst Full Mode beenden")
            try:
                if path.endswith("stroke"):
                    result = dispatch.call(marking.stroke, body.get("object"), body.get("op") or {},
                                           bool(body.get("mirror_x")), timeout=120)
                elif path.endswith("label"):
                    result = dispatch.call(marking.edit_label, body.get("old"), body.get("new"), body.get("color"),
                                           bool(body.get("delete")), timeout=120)
                elif path.endswith("undo"):
                    result = dispatch.call(marking.undo, body.get("object"), timeout=120)
                else:
                    result = dispatch.call(marking.finish, project, timeout=300)
            except Exception as error:
                return self._error(409, str(error))
            return self._send(200, result)
        if path == "/api/lock":
            locked = bool(body.get("locked"))
            if locked and self.app.mode != "gui":
                return self._error(409, "This Chisel server runs without a Blender window (background mode), "
                                        "so there is no Full mode here. Stop it and start the server "
                                        "in the Blender panel “Chisel”.")
            saved = False
            try:
                if locked:
                    self.app.enter_full()
                elif project.user_lock is not None:
                    saved = self.app.leave_full()  # a step only when something changed
            except Exception as error:
                return self._error(500, f"Checkpoint fehlgeschlagen: {error}")
            return self._send(200, {"locked": locked, "saved": saved})
        match = re.fullmatch(r"/api/versions/(v\d{4})/restore", path)
        if match:
            if project.user_lock:
                return self._error(409, "Erst Full Mode beenden")
            from . import blender_ops
            try:
                result = dispatch.call(blender_ops.version_restore, project, match.group(1), timeout=300)
            except Exception as error:
                return self._error(409, str(error))
            return self._send(200, result)
        if path == "/api/objects/hide":  # viewer only: nothing changes in Blender
            try:
                names = body.get("names") or [body.get("name")]
                return self._send(200, {"hidden": project.set_hidden(names, bool(body.get("hidden")))})
            except ValueError as error:
                return self._error(400, str(error))
        if path == "/api/objects/delete":
            if project.user_lock:
                return self._error(409, "Full mode is on: delete the object in Blender, then click Done.")
            if body.get("version") and body.get("version") != project.state.get("active"):
                return self._error(409, "This is not the current step. Load it in Blender first, then delete.")
            from . import blender_ops
            try:
                result = dispatch.call(blender_ops.user_delete, project, body.get("names") or [], timeout=300)
            except Exception as error:
                return self._error(409, str(error))
            return self._send(200, result)
        self._error(404, "Not found")

    def do_DELETE(self):
        path, query = self._parsed()
        if not self._guard(query):
            return
        match = re.fullmatch(r"/api/annotations/(n\d{4})", path)
        if match and self.app.project.delete_annotation(match.group(1)):
            return self._send(204)
        if path.startswith("/api/guides"):
            from . import guides
            if guides.route(self, "DELETE", path):
                return
        match = re.fullmatch(r"/api/folders/(f\d{4})", path)
        if match:
            gone = self.app.project.delete_folder(match.group(1))
            return self._send(200, self._with_sync({"deleted": gone})) if gone else self._error(404, "Not found")
        match = re.fullmatch(r"/api/masks/(m\d{4})", path)
        if match:
            part=self.app.project.mask(match.group(1))
            if part and part.get('space') and part.get('face_groups') is not None:
                from .sculpt_lifecycle import delete_edit
                try:
                    res=dispatch.call(delete_edit,self.app,self.app.project,match.group(1),timeout=300)
                    return self._send(200,res)
                except Exception as error:
                    return self._error(409,str(error))
            if self.app.project.delete_mask(match.group(1)):
                return self._send(200, self._with_sync({"deleted": match.group(1)}))
            return self._error(404, "Not found")
        match = re.fullmatch(r"/api/references/(r\d{4})", path)
        if match:
            from . import references
            if references.remove(self.app, match.group(1)):
                return self._send(204)
        match = re.fullmatch(r"/api/models/bind/([a-z0-9_]+)", path)
        if match:
            try:
                return self._send(200, self.app.models_unbind(match.group(1)))
            except ValueError as error:
                return self._error(409, str(error))
        match = re.fullmatch(r"/api/images/(i\d{4})", path)
        if match:
            gone = self.app.images.delete(match.group(1))
            return self._send(200, gone) if gone else self._error(404, "Not found")
        if path == "/api/images/bind":
            return self._send(200, self.app.images.unbind())
        self._error(404, "Not found")

    def _downloads_post(self, path, body):
        """Bild tab, 'Modelle laden': the person starts a download (license accepted) or opens the setup."""
        if not isinstance(body, dict):
            return self._error(400, "Body must be a JSON object")
        if path == "/api/downloads/cancel":
            return self._send(200, self.app.downloads.cancel())
        if path == "/api/setup/open":
            from .downloads import open_setup
            try:
                return self._send(200, open_setup(body.get("windows") is True))
            except (ValueError, OSError) as error:
                return self._error(409, str(error))
        try:
            job, listing = self.app.downloads.start(body.get("id"), body.get("accept_license"))
        except ValueError as error:
            return self._error(409, str(error))
        if job is None:
            return self._send(200, {"job_id": None, "already_present": True, "downloads": listing})
        return self._send(200, {"job_id": job.id, "status": job.status})

    def _images_post(self, path, body):
        """Bild tab: connect ComfyUI, LoRA folders, settings, generate, use a picture as reference or for 3D."""
        studio = self.app.images
        if not isinstance(body, dict):
            return self._error(400, "Body must be a JSON object")
        try:
            if path == "/api/images/bind":
                runtime = body.get("runtime") if body.get("runtime") in ("wsl", "windows") else None
                return self._send(200, studio.bind(path=body.get("path") or None, runtime=runtime))
            if path == "/api/images/refresh":
                return self._send(200, studio.refresh())
            if path == "/api/images/loras":
                if body.get("remove"):
                    return self._send(200, studio.remove_lora_dir(body["remove"]))
                return self._send(200, studio.add_lora_dir(body.get("path")))
            if path == "/api/images/settings":
                return self._send(200, studio.save_settings(body))
            if path == "/api/images/triggers":  # the person's click: compare with Civitai, or own words
                if body.get("compare"):
                    result = studio.triggers.compare(body.get("names") or None)
                    return self._send(200, dict(result, catalog=studio.catalog()))
                return self._send(200, studio.triggers.set_own(body.get("name"), body.get("words")))
            if path == "/api/images/generate":
                job, params = studio.generate(body)
                return self._send(200, {"job_id": job.id, "status": job.status, "params": params})
            match = re.fullmatch(r"/api/images/(i\d{4})/reference", path)
            if match:
                return self._send(201, studio.as_reference(match.group(1), body.get("comment"), body.get("view")))
            match = re.fullmatch(r"/api/images/(i\d{4})/to3d", path)
            if match:
                from .tools.helpers import _generate
                file = studio.image_file(match.group(1))
                if file is None:
                    return self._error(404, "Picture not found")
                return self._send(200, _generate(self.app, {
                    "backend": body.get("backend") or "trellis", "image_id": match.group(1),
                    "name": body.get("name") or "Generiert", "quality": body.get("quality") or "normal",
                    "sheet": bool(body.get("sheet"))}))
        except ValueError as error:
            return self._error(409, str(error))
        except Exception as error:
            return self._error(500, f"Fehlgeschlagen: {error}")
        return self._error(404, "Not found")

    def _with_sync(self, result, group_update=None):
        """mirror folders and masks into Blender; a failure is reported, the stored change stays"""
        from . import mask_objects
        try:
            dispatch.call(mask_objects.sync, self.app.project, group_update, timeout=60)
        except Exception as error:
            result = dict(result)
            result["blender_warning"] = mask_objects.sync_failure(error)
        return result

    # --------------------------------------------------------------- MCP
    def _mcp(self, body):
        session = self.headers.get("Mcp-Session-Id") or secrets.token_hex(16)
        headers = {"Mcp-Session-Id": session}
        if isinstance(body, list):
            replies = [r for r in (self.app.rpc(m) for m in body) if r is not None]
            if not replies:
                return self._send(202, headers=headers)
            return self._send(200, replies, headers=headers)
        reply = self.app.rpc(body)
        if reply is None:
            return self._send(202, headers=headers)
        return self._send(200, reply, headers=headers)

    # ----------------------------------------------------------- viewer
    def _static(self, name):
        root = VIEWER_DIR.resolve()
        target = (root / name).resolve()
        if root not in target.parents and target != root or not target.is_file():
            return self._error(404, "Not found")
        kind = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if target.suffix == ".js":
            kind = "text/javascript"
        self._send(200, target.read_bytes(), content_type=kind + ("; charset=utf-8" if kind.startswith("text") else ""))

    def _events(self):
        hub = self.app.project.events
        q = hub.subscribe()
        self.close_connection = True
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            last = time.time()
            while True:
                try:
                    event, data = q.get(timeout=15)
                    self.wfile.write(f"event: {event}\ndata: {data}\n\n".encode("utf-8"))
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
                if self.app.httpd is None or time.time() - last > 3600 * 12:
                    break
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            hub.unsubscribe(q)
