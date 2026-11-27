# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""MCP tool catalog, split by topic. `build(app)` returns the tools in their fixed order, `call()` runs one."""

from . import catalog_scene, catalog_masks, catalog_model, catalog_texture, catalog_parts, catalog_rig, catalog_edit, catalog_review, catalog_runtime
from .base import BATCHABLE, LOCKED, BuildError, Tool  # noqa: F401  (part of the interface)
from .run import call  # noqa: F401

_CATALOGS = (catalog_scene, catalog_masks, catalog_model, catalog_texture, catalog_parts, catalog_rig, catalog_edit, catalog_review, catalog_runtime)


def build(app):
    """Return the tool list for this server instance (the order is the order agents see)."""

    class _CurrentProject:  # always the project that is open right now (it can be switched)
        def __getattr__(self, attr):
            return getattr(app.project, attr)

    project = _CurrentProject()

    def summary(label):
        return lambda args: label

    tools = [t for catalog in _CATALOGS for t in catalog.tools(app, project, summary)]
    return [t for t in tools if t.enabled]
