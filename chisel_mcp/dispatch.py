# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Run Blender work on the main thread.

bpy is not thread-safe. HTTP handler threads hand callables to this queue and
wait; the main thread drains it, either from a bpy.app.timers callback (GUI)
or from the loop in run_headless.py (background mode).
"""

import queue
import threading

_main = threading.main_thread()
_queue = queue.Queue()


class _Job:
    __slots__ = ("fn", "args", "kwargs", "done", "result", "error")

    def __init__(self, fn, args, kwargs):
        self.fn, self.args, self.kwargs = fn, args, kwargs
        self.done = threading.Event()
        self.result = None
        self.error = None


def call(fn, *args, timeout=300, **kwargs):
    """Run fn on the main thread and return its result (re-raises errors)."""
    if threading.current_thread() is _main:
        return fn(*args, **kwargs)
    job = _Job(fn, args, kwargs)
    _queue.put(job)
    if not job.done.wait(timeout):
        raise TimeoutError("Blender did not finish the request in time")
    if job.error is not None:
        raise job.error
    return job.result


def pump(limit=8):
    """Process up to `limit` queued jobs. Must be called on the main thread."""
    count = 0
    while count < limit:
        try:
            job = _queue.get_nowait()
        except queue.Empty:
            break
        try:
            job.result = job.fn(*job.args, **job.kwargs)
        except BaseException as error:  # handed back to the waiting thread
            job.error = error
        finally:
            job.done.set()
        count += 1
    return count
