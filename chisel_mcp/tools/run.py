# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Running a tool: argument checks, LOCKED, mask guard, checkpoints, background jobs."""

import traceback

from .. import dispatch
from .base import BATCHABLE, BuildError, LOCKED, _error, _masks, _ops, _text


def call(app, name, arguments):
    tool = app.tools_by_name.get(name)
    if tool is None:
        return _error(f"Unknown tool '{name}'")
    arguments = dict(arguments or {})
    from ..blender_ops import ToolError

    background = bool(arguments.pop("background", False)) and tool.background
    if tool.write and app.project.user_lock:
        return _error(LOCKED)

    if tool.direct:
        try:
            result = tool.fn(arguments)
        except (ToolError, ValueError) as error:
            return _error(str(error))
        image = None
        if isinstance(result, tuple):
            result, image = result
        content = [{"type": "text", "text": _text(result)}]
        if image:
            content.append({"type": "image", "data": image, "mimeType": "image/png"})
        return {"content": content, "structuredContent": result, "isError": False}

    def run_build(job):
        results, failed = [], None
        steps = arguments.get("steps") or []
        for index, step in enumerate(steps):
            if job is not None:
                if job.cancel_event.is_set():
                    failed = {"step": index, "tool": step.get("tool"), "error": "cancelled"}
                    break
                app.jobs.update(job, index / max(len(steps), 1), f"Schritt {index + 1}/{len(steps)}: {step.get('tool')}")
            inner = app.tools_by_name.get(step.get("tool"))
            if inner is None or inner.name not in BATCHABLE:
                failed = {"step": index, "tool": step.get("tool"), "error": "tool not allowed in build"}
                break
            try:
                _masks().guard(app.project, inner.name, step.get("args") or {})
                results.append({"step": index, "tool": inner.name, "result": inner.fn(step.get("args") or {})})
            except ToolError as error:
                failed = {"step": index, "tool": inner.name, "error": str(error)}
                break
            except Exception as error:
                detail = "".join(traceback.format_exception_only(type(error), error)).strip()
                failed = {"step": index, "tool": inner.name, "error": detail}
                break
        return results, failed

    def run(job=None):
        ops = _ops()
        if job is not None and tool.write and app.project.user_lock:
            raise ToolError(LOCKED)
        if tool.write and name not in ("version_restore", "project_new", "project_open", "project_open_blend"):
            ops.require_scene(app.project)  # before changing anything: Blender may hold a foreign scene
        if name == "render_preview":
            info, image = ops.render_preview(app.project, **arguments)
            return info, image
        if name == "segment_view":
            from .. import segment
            info, image = segment.segment_view(app.project, **arguments)
            return info, image
        if tool.write and name not in ("build", "version_restore", "version_checkpoint", "mask_densify"):
            _masks().guard(app.project, name, arguments)  # the person's masks are read-only for agents
        if name == "build":
            results, failed = run_build(job)
            result = {"completed": len(results), "steps": results}
            if failed:
                result["failed"] = failed
            if results:
                label = arguments.get("label") or "Build"
                meta = ops.checkpoint(app.project, label + (" (partly)" if failed else ""), tool="build")
                result["version"] = meta["id"]
            if failed:
                raise BuildError(result)
            return result, None
        result = tool.fn(arguments)
        if tool.write and name != "version_restore":
            meta = ops.checkpoint(app.project, tool.checkpoint_label(arguments) if tool.checkpoint_label else name,
                                  tool=name)
            result = dict(result or {}, version=meta["id"])
        return result, None

    if background:
        label = tool.checkpoint_label(arguments) if tool.checkpoint_label else name
        job = app.jobs.submit(name, label, main=lambda j, _interim: run(j)[0])
        result = {"job_id": job.id, "status": job.status,
                  "next": f"Call job_wait with job_id '{job.id}' until status is done or failed."}
        return {"content": [{"type": "text", "text": _text(result)}], "structuredContent": result, "isError": False}

    try:
        result, image = dispatch.call(run, timeout=app.call_timeout)
    except BuildError as error:
        payload = error.args[0]
        return _error("build stopped at step %d (%s): %s. Completed: %s"
                      % (payload["failed"]["step"], payload["failed"]["tool"], payload["failed"]["error"],
                         _text(payload)), payload)
    except (ToolError, TimeoutError) as error:
        return _error(str(error))
    except Exception as error:
        detail = "".join(traceback.format_exception_only(type(error), error)).strip()
        return _error(f"Blender error: {detail}")

    content = [{"type": "text", "text": _text(result)}]
    if image:
        content.append({"type": "image", "data": image, "mimeType": "image/png"})
    out = {"content": content, "isError": False}
    if isinstance(result, dict):
        out["structuredContent"] = result
    return out
