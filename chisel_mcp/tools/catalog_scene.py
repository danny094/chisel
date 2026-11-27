# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: Projects and the scene overview."""

from .base import Tool, _ops, _switch


def tools(app, project, summary):
    return [
        Tool(
            "project_list", "List projects",
            "All projects (one per creation) with version count and last step, plus which one is open.",
            {}, lambda a: app.projects(), direct=True,
        ),
        Tool(
            "project_new", "New project",
            "Start a new creation: saves the current scene, then opens an EMPTY scene in a new project with its "
            "own versions, annotations and references. Use this before building something unrelated.",
            {"properties": {"name": {"type": "string", "description": "e.g. 'Stadthaus' or 'Baum Studie'"}},
             "required": ["name"]},
            lambda a: _switch(app, a["name"], True), write=True, direct=True,
        ),
        Tool(
            "project_open", "Open project",
            "Switch to another project: saves the current scene and loads that project's last state.",
            {"properties": {"name": {"type": "string"}}, "required": ["name"]},
            lambda a: _switch(app, a["name"], False), write=True, direct=True,
        ),
        Tool(
            "scene_inspect", "Inspect scene",
            "List all objects with transform, size, vertex/triangle counts, modifiers and materials. "
            "Start here. Units are meters, Z is up, the front of a model faces -Y. Objects marked 'user_mask' are "
            "the person's own part masks (read-only, details via masks_list).",
            {}, lambda a: _ops().scene_inspect(app.project),
        ),
    ]
