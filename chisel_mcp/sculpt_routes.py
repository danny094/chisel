# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""/api/sculpt for the viewer's Sculpt mode (see sculpting.py). Returns False when the path is not ours."""


def route(handler, method, path, query=None, body=None):
    if not path.startswith("/api/sculpt/"):
        return False
    from . import dispatch, sculpting, sculpt_guard
    project = handler.app.project
    if method == "POST" and getattr(project, "_sculpt_uncertain", False):
        handler._error(409, sculpt_guard.UNCERTAIN)
        return True
    body = body or {}

    def write_mesh(name, operation, *args, timeout=300):
        expected = (body.get("changed") or {}).get("revision") or body.get("revision")
        return dispatch.call(sculpt_guard.checked_write, handler.app, project, name,
                             expected, operation, *args, timeout=timeout)

    try:
        if method == "POST" and path == "/api/sculpt/groom":
            from .groom.session import command
            result = dispatch.call(command, handler.app, project, body, timeout=90)
        elif method == "POST" and path == "/api/sculpt/join":
            from . import sculpt_join
            result = dispatch.call(sculpt_join.command, handler.app, project, body, timeout=300)
        elif method == "POST" and path == "/api/sculpt/clipboard":
            from .viewer_clipboard import command
            result = dispatch.call(command, handler.app, project, body, timeout=300)
        elif path == "/api/sculpt/catalog":
            from . import sculpt_catalog
            if method == "GET":
                result = dispatch.call(sculpt_catalog.catalog, project)
            else:
                result = dispatch.call(sculpt_catalog.action, handler.app, project, body, timeout=180)
        elif method == "POST" and path == "/api/sculpt/masks":
            from . import sculpt_masks
            result = dispatch.call(sculpt_masks.update, handler.app, project, body, timeout=60)
        elif path == "/api/sculpt/object" and method in ("GET", "POST"):
            from . import sculpt_transform
            data = body if method == "POST" else {k: v[0] for k, v in (query or {}).items()}

            def object_call():
                if handler.app.project is not project:
                    raise ValueError("stale-part")
                return sculpt_transform.transform(project, data, method == "POST")

            result = dispatch.call(object_call, timeout=300)
        elif path == "/api/sculpt/strand":
            from . import sculpt_strand

            def strand_call():
                if handler.app.project is not project or not project.user_lock:
                    raise ValueError("Die Szene wurde geändert. Strang neu öffnen.")
                if method == "GET":
                    params = query or {}
                    return sculpt_strand.state(project,(params.get("object") or [""])[0],
                                               (params.get("strand") or [None])[0], (params.get("scale") or [None])[0])
                from .sculpt_catalog import remember_bindings
                with project._lock:
                    result = sculpt_strand.save(project, body)
                    remember_bindings(project)
                    return result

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
            from . import sculpt_lifecycle
            def remove():
                if (handler.app.project is not project or project.reference_scope!=body.get('scope') or
                        body.get('version')!=project.state.get('active')):
                    raise ValueError(sculpt_guard.STALE)
                return sculpt_lifecycle.delete(project,body.get("objects"),body.get('expected') or {})
            result = dispatch.call(remove,timeout=300)
        elif method == "POST" and path == "/api/sculpt/pose":
            from . import sculpt_threads
            result = dispatch.call(sculpt_threads.pose, project, body.get("deltas") or {}, body.get("threads"),
                                   timeout=300)
        elif method == "POST" and path == "/api/sculpt/edit":
            from . import sculpt_handoff
            def enter_edit():
                if handler.app.project is not project or not body.get("id"):
                    raise ValueError(sculpt_guard.STALE)
                return sculpt_handoff.open_edit(project, body["id"], body.get("stamp"), body.get("revision"))
            result = dispatch.call(enter_edit, timeout=120)
        elif method == "GET" and path == "/api/sculpt/mesh":
            name = ((query or {}).get("object") or [""])[0]
            result = dispatch.call(sculpting.mesh, name, project, timeout=120)
        elif method == "POST" and path == "/api/sculpt/apply":
            name = body.get("object")
            result = write_mesh(name, sculpting.apply, name, body.get("changed"))
        elif method == "POST" and path == "/api/sculpt/remesh/preview":
            from . import sculpt_preview
            result = dispatch.call(sculpt_preview.prepare, handler.app, project, body, timeout=300)
        elif method == "POST" and path == "/api/sculpt/remesh/cancel":
            from . import sculpt_preview
            result = dispatch.call(sculpt_preview.cancel, project, body.get("ticket"))
        elif method == "POST" and path == "/api/sculpt/remesh" and "ticket" in body:
            from . import sculpt_preview
            name = body.get("object")
            result = write_mesh(name, sculpt_preview.commit, name, body, timeout=300)
        elif method == "POST" and path == "/api/sculpt/remesh":
            from . import sculpt_remesh
            name = body.get("object")
            result = write_mesh(name, sculpt_remesh.remesh, name, body.get("changed"),
                                int(body.get("resolution") or 128), bool(body.get("details", True)),
                                body.get("previewMM"), timeout=600)
        elif method == "POST" and path in ("/api/sculpt/ball", "/api/sculpt/merge"):
            from . import sculpt_parts
            changed = body.get("changed")
            if path.endswith("ball"):
                name = body.get("like")
                op, args, timeout = sculpt_parts.ball, (body.get("center"), body.get("radius", 0.1), name, changed), 300
            else:
                name = body.get("active")
                op, args, timeout = sculpt_parts.merge, (body.get("objects"), name, changed), 600
            if changed:
                result = write_mesh(name, op, *args, timeout=timeout)
            else:
                result = dispatch.call(op, project, *args, timeout=timeout)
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
