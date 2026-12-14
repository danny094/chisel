# SPDX-License-Identifier: AGPL-3.0-or-later
"""Persistent MCP credential and separate, process-local Viewer sessions."""

import os
import secrets
import stat
import tempfile
import threading
import time
from pathlib import Path

VIEWER_SESSION_TTL = 12 * 3600


def token_path():
    import bpy

    config = bpy.utils.user_resource("CONFIG")
    if not config or not Path(config).is_absolute():
        raise RuntimeError("Cannot locate the Blender profile for the Chisel token.")
    return Path(config) / "chisel" / "mcp-token"


def valid_token(value):
    return 0 < len(value) <= 4096 and all("!" <= c <= "~" for c in value)


def _read_token(path):
    if path.is_symlink():
        raise ValueError("Token path must not be a symbolic link.")
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    with os.fdopen(fd, "rb") as handle:
        info = os.fstat(handle.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("Token path is not a regular file.")
        if os.name == "posix" and (info.st_uid != os.getuid() or info.st_mode & 0o077):
            raise ValueError("Token file is not private to your account.")
        value = handle.read(4098).decode("ascii").strip()
    if value and not valid_token(value):
        raise ValueError("Stored token is invalid.")
    return value


def load_or_create_token(path, preferred=None):
    """Honor an existing preference, otherwise reuse or atomically create the profile token."""
    path = Path(path)
    preferred = preferred if preferred and preferred.strip() else None
    if preferred and not valid_token(preferred):
        raise ValueError("The configured token must contain printable ASCII without spaces.")
    try:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        parent = path.parent.lstat()
        if not stat.S_ISDIR(parent.st_mode) or (os.name == "posix" and
                (parent.st_uid != os.getuid() or parent.st_mode & 0o022)):
            raise ValueError("Token directory is not safe.")
        try:
            existing = _read_token(path)
        except FileNotFoundError:
            existing = None
        if existing and (not preferred or preferred == existing):
            return existing
        token = preferred or secrets.token_urlsafe(32)
        fd, temp_name = tempfile.mkstemp(prefix=".mcp-token-", dir=path.parent)
        try:
            with os.fdopen(fd, "w", encoding="ascii") as handle:
                handle.write(token + "\n")
                handle.flush()
                os.fsync(handle.fileno())
            if existing is not None:
                os.replace(temp_name, path)
            else:
                try:
                    os.link(temp_name, path)
                except FileExistsError:
                    return load_or_create_token(path, preferred)
        finally:
            Path(temp_name).unlink(missing_ok=True)
        return token
    except (OSError, ValueError):
        # Do not include file contents or raw decoder exceptions in the error or console.
        raise RuntimeError("Cannot initialize the private Chisel MCP token file.") from None


class ViewerSessions:
    def __init__(self):
        self.grants = {}
        self.sessions = {}
        self.lock = threading.Lock()

    def _prune(self, now):
        for entries in (self.grants, self.sessions):
            for key in [key for key, expiry in entries.items() if expiry <= now]:
                del entries[key]

    def launch(self):
        with self.lock:
            now = time.monotonic()
            self._prune(now)
            code = secrets.token_urlsafe(32)
            self.grants[code] = now + 90
            return code

    def exchange(self, code):
        with self.lock:
            now = time.monotonic()
            self._prune(now)
            if not self.grants.pop(code, None):
                return None
            session = secrets.token_urlsafe(32)
            self.sessions[session] = now + VIEWER_SESSION_TTL
            return session

    def allows(self, session):
        with self.lock:
            return self.sessions.get(session, 0) > time.monotonic()
