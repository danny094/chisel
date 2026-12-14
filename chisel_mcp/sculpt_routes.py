# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""/api/sculpt for the viewer's Sculpt mode (see sculpting.py). Returns False when the path is not ours."""


def route(handler, method, path, query=None, body=None):
    if not path.startswith("/api/sculpt/"):
        return False
    from . import dispatch, sculpting
    project = handler.app.project
    body = body or {}
    try:
        if path == "/api/sculpt/strand":
            from . import sculpt_strand

            def strand_call():
                if handler.app.project is not project or not project.user_lock:
                    raise ValueError("Die Szene wurde geändert. Strang neu öffnen.")
                if method == "GET":
                    params = query or {}
                    return sculpt_strand.state(project,(params.get("object") or [""])[0],
                                               (params.get("strand") or [None])[0])
                return sculpt_strand.save(project, body)

            if method not in ("GET", "POST"):
                return False
            result = dispatch.call(strand_call, timeout=120)
        elif method == "GET" and path == "/api/sculpt/strands":
            from . import sculpt_strand
            result = dispatch.call(sculpt_strand.meshes, timeout=60)
        elif path == "/api/sculpt/threads":  # plain JSON in the project folder: no Blender, no step
            from . import sculpt_threads
            if method == "GET":
                result = sculpt_threads.load(project)
            elif method == "POST":
                result = sculpt_threads.save(project, body)
            else:
                return False
        elif method == "POST" and path == "/api/sculpt/delete":
            from . import sculpt_threads
            result = dispatch.call(sculpt_threads.delete_parts, project, body.get("objects") or [], timeout=300)
        elif method == "POST" and path == "/api/sculpt/pose":
            from . import sculpt_threads
            result = dispatch.call(sculpt_threads.pose, project, body.get("deltas") or {}, body.get("threads"),
                                   timeout=300)
        elif method == "GET" and path == "/api/sculpt/mesh":
            name = ((query or {}).get("object") or [""])[0]
            result = dispatch.call(sculpting.mesh, name, timeout=120)
        elif method == "POST" and path == "/api/sculpt/apply":
            result = dispatch.call(sculpting.apply, project, body.get("object"), body.get("changed"), timeout=300)
        elif method == "POST" and path == "/api/sculpt/remesh":
            from . import sculpt_remesh
            result = dispatch.call(sculpt_remesh.remesh, project, body.get("object"), body.get("changed"),
                                   int(body.get("resolution") or 128),
                                   bool(body.get("details", True)), timeout=600)
        elif method == "POST" and path in ("/api/sculpt/ball", "/api/sculpt/merge"):
            from . import sculpt_parts
            if path.endswith("ball"):
                result = dispatch.call(sculpt_parts.ball, project, body.get("center"), body.get("radius", 0.1),
                                       body.get("like"), body.get("changed"), timeout=300)
            else:
                result = dispatch.call(sculpt_parts.merge, project, body.get("objects"), body.get("active"),
                                       body.get("changed"), timeout=600)
        elif method == "POST" and path == "/api/sculpt/blob":
            result = dispatch.call(sculpting.blob, project, body.get("detail", 3), body.get("radius", 0.5),
                                   timeout=300)
        else:
            return False
    except Exception as error:
        handler._error(409, str(error))
        return True
    handler._send(200, result)
    return True
