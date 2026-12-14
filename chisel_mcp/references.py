# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Reference images with comments: stored in the project, shown in viewer and Blender."""

import base64
import re
import time
from pathlib import Path

from . import dispatch
from .project import REF_VIEWS

MAX_IMAGE_BYTES = 12 * 1024 * 1024
DATA_URL = re.compile(r"^data:image/[a-z+.-]+;base64,", re.I)


def sniff(raw):
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if raw.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return ".webp"
    return None


def decode(data):
    if not isinstance(data, str) or not data:
        raise ValueError("Picture missing")
    data = DATA_URL.sub("", data.strip())
    raw = base64.b64decode(data, validate=False)
    if len(raw) > MAX_IMAGE_BYTES:
        raise ValueError("Picture is larger than 12 MB")
    return raw


def add(app, raw, comment, view=None, obj=None, author="user"):
    project = app.project
    return project.add_reference(prepare(project, raw, comment, view, obj, author))


def prepare(project, raw, comment, view, obj, author):
    from . import blender_ops

    comment = (comment or "").strip()
    if not comment:
        raise ValueError("Please add a comment: what should the agent take from the picture?")
    if view in ("", "none", None):
        view = None
    if view is not None and view not in REF_VIEWS:
        raise ValueError(f"view muss einer von {', '.join(REF_VIEWS)} sein")
    ext = sniff(raw)
    if ext is None:
        raise ValueError("Only PNG, JPEG or WebP")
    rid = project.reserve_reference()
    original = project.references_dir / f"{rid}_orig{ext}"
    try:
        original.write_bytes(raw)
        _, size = dispatch.call(blender_ops.reference_prepare, project, rid, original, timeout=120)
    except Exception:
        (project.references_dir / f"{rid}.png").unlink(missing_ok=True)
        original.unlink(missing_ok=True)
        raise
    meta = {
        "id": rid, "comment": comment[:2000], "view": view, "object": (obj or None), "author": author,
        "width": size[0], "height": size[1], "created": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "placement": None,
    }
    if view:
        try:
            meta["placement"] = dispatch.call(blender_ops.reference_place, project, meta, timeout=60)
        except Exception as error:  # placement is a convenience, the reference still counts
            print("Chisel: reference placement failed:", error)
    return meta


def add_from_path(app, path, comment, view=None, obj=None):
    p = Path(path)
    if not p.is_file():
        raise ValueError(f"File not found: {path}")
    return add(app, p.read_bytes(), comment, view, obj, author="agent")


def remove(app, rid):
    from . import blender_ops

    if app.project.reference(rid) is None:
        return None
    try:
        dispatch.call(blender_ops.reference_unplace, rid, timeout=60)
    except Exception as error:
        print("Chisel: reference cleanup failed:", error)
    return app.project.remove_reference(rid)


def update(app, rid, comment=None, view="__keep__"):
    from . import blender_ops

    ref = app.project.reference(rid)
    if ref is None:
        return None
    fields = {}
    if comment is not None:
        if not comment.strip():
            raise ValueError("The comment must not be empty")
        fields["comment"] = comment.strip()[:2000]
    if view != "__keep__":
        view = view or None
        if view is not None and view not in REF_VIEWS:
            raise ValueError(f"view muss einer von {', '.join(REF_VIEWS)} sein")
        fields["view"] = view
        ref["view"] = view
        fields["placement"] = dispatch.call(blender_ops.reference_place, app.project, ref, timeout=60) if view \
            else dispatch.call(blender_ops.reference_unplace, rid, timeout=60)
    return app.project.update_reference(rid, **fields)
