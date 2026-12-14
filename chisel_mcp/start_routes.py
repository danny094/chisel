# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""/api/start for the viewer's start screen (see project_shelf.py). Plain files in the projects folder, no Blender.
Returns False when the path is not ours."""

import re


def route(handler, method, path, query=None, body=None):
    if not path.startswith("/api/start"):
        return False
    from . import project_shelf as shelf
    app = handler.app
    root = app.projects_root
    body = body or {}
    try:
        if method == "GET" and path == "/api/start":
            handler._send(200, shelf.listing(root, app.project.name))
            return True
        match = re.fullmatch(r"/api/start/thumb/([^/]{1,60})\.png", path)
        if method == "GET" and match:
            from urllib.parse import unquote
            file = shelf.thumb(root, unquote(match.group(1)))
            if file is None:
                handler._error(404, "Not found")
            else:
                handler._send(200, file.read_bytes(), content_type="image/png", headers={"Cache-Control": "no-cache"})
            return True
        if method != "POST":
            return False
        if path == "/api/start/archive":
            result = shelf.archive(root, body.get("name"), body.get("archived", True))
        elif path == "/api/start/delete":
            result = shelf.delete(root, body.get("name"), app.project.name)
        elif path == "/api/start/link":
            result = shelf.link(root, body.get("path"))
        elif path == "/api/start/unlink":
            result = shelf.unlink(root, body.get("path"))
        else:
            return False
    except ValueError as error:
        handler._error(409, str(error))
        return True
    handler._send(200, result)
    return True
