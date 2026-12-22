# SPDX-License-Identifier: AGPL-3.0-or-later
"""Sculpt-specific protection against stale mesh writes and ambiguous publication."""
import hashlib
import json

from .ops.base import ToolError


UNCERTAIN = "Save status uncertain. Check Versions and reopen the project before continuing Sculpt."
STALE = "This sculpt view is out of date. Check Versions and reopen the mesh before editing."


def revision(project, obj, positions, triangles):
    """Bind a delta to its actual local mesh. Posing changes only the world transform."""
    uid = obj.data.session_uid
    generation = getattr(project, "_sculpt_generations", {}).get(uid, 0)
    key = hashlib.sha256(f"{project.reference_scope}:{obj.session_uid}:{uid}:{generation}:".encode())
    if obj.get("chisel_mask"):
        key.update(repr((obj.get("chisel_stamp"), tuple(tuple(r) for r in obj.matrix_world))).encode())
    key.update(positions.ravel())
    key.update(triangles.ravel())
    return key.hexdigest()


def checked_write(app, project, name, expected, operation, *args):
    """Check and mutate in one Blender dispatch, never on the HTTP worker."""
    from . import sculpting
    if app.project is not project or not expected:
        raise ToolError(STALE)
    if getattr(project, "_sculpt_uncertain", False):
        raise ToolError(UNCERTAIN)
    obj = sculpting.target(name, project)
    if revision(project, obj, *sculpting.mesh_surface_arrays(obj.data)) != expected:
        raise ToolError(STALE)
    uid = obj.data.session_uid
    if obj.get("chisel_mask"):
        with project._lock:
            result = operation(project, *args)
    else:
        result = operation(project, *args)
    # Even a zero delta must not publish another version on an HTTP retry.
    if not hasattr(project, "_sculpt_generations"):
        project._sculpt_generations = {}
    generations = project._sculpt_generations
    generations[uid] = generations.get(uid, 0) + 1
    return result


def history(project):
    with project._lock:
        return project.state["active"], [v["id"] for v in project.state["versions"]]


def publication_uncertain(project, previous):
    """A reservation alone can advance next_version. Never undo an indexed step."""
    if previous is None:
        return False
    with project._lock:
        try:
            disk = json.loads(project.state_file.read_text(encoding="utf-8"))
            stored = disk["active"], [v["id"] for v in disk["versions"]]
            if history(project) == previous == stored:
                return False
        except (OSError, ValueError, KeyError, TypeError):
            pass
        project._sculpt_uncertain = True
        return True
