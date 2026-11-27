# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Background jobs: long operations return a job id at once and report progress.

A job has an optional `worker` (runs in its own thread: downloads, subprocesses)
and an optional `main` step (runs on Blender's main thread via dispatch.call).
"""

import itertools
import threading
import time

from . import dispatch

KEEP_FINISHED = 50


class JobCancelled(Exception):
    pass


class Job:
    def __init__(self, job_id, kind, label):
        self.id, self.kind, self.label = job_id, kind, label
        self.status = "queued"  # queued, running, done, failed, cancelled
        self.progress = 0.0
        self.message = ""
        self.result = None
        self.error = None
        self.created = time.time()
        self.started = self.finished = None
        self.cancel_event = threading.Event()
        self.done_event = threading.Event()

    def check_cancel(self):
        if self.cancel_event.is_set():
            raise JobCancelled()

    def view(self, full=True):
        data = {
            "job_id": self.id, "kind": self.kind, "label": self.label, "status": self.status,
            "progress": round(self.progress, 3), "message": self.message,
            "elapsed_s": round((self.finished or time.time()) - (self.started or self.created), 1),
        }
        if full and self.status == "done":
            data["result"] = self.result
        if self.error is not None:
            data["error"] = self.error
        return data


class JobManager:
    def __init__(self, events=None):
        self.events = events
        self._jobs = {}
        self._lock = threading.Lock()
        self._ids = itertools.count(1)

    def _publish(self, job):
        if self.events:
            self.events.publish("job", job.view(full=False))

    def update(self, job, progress=None, message=None):
        if progress is not None:
            job.progress = max(0.0, min(1.0, float(progress)))
        if message is not None:
            job.message = str(message)[:300]
        self._publish(job)

    def submit(self, kind, label, worker=None, main=None, main_timeout=3600):
        job = Job("job_%04d" % next(self._ids), kind, label)
        with self._lock:
            self._jobs[job.id] = job
            finished = [j for j in self._jobs.values() if j.finished]
            for old in sorted(finished, key=lambda j: j.finished)[:-KEEP_FINISHED]:
                self._jobs.pop(old.id, None)

        def run():
            job.status, job.started = "running", time.time()
            self._publish(job)
            try:
                job.check_cancel()
                interim = worker(job) if worker else None
                job.check_cancel()
                if main:
                    job.result = dispatch.call(main, job, interim, timeout=main_timeout)
                else:
                    job.result = interim
                job.status, job.progress = "done", 1.0
            except JobCancelled:
                job.status = "cancelled"
            except Exception as error:
                job.status = "failed"
                payload = error.args[0] if error.args and isinstance(error.args[0], dict) else None
                job.error = payload or str(error) or type(error).__name__
            finally:
                job.finished = time.time()
                job.done_event.set()
                self._publish(job)

        threading.Thread(target=run, name=f"chisel-{job.id}", daemon=True).start()
        self._publish(job)
        return job

    def get(self, job_id):
        with self._lock:
            return self._jobs.get(job_id)

    def list(self):
        with self._lock:
            jobs = list(self._jobs.values())
        return [j.view(full=False) for j in sorted(jobs, key=lambda j: j.created, reverse=True)]

    def wait(self, job_id, seconds):
        job = self.get(job_id)
        if job is None:
            return None
        job.done_event.wait(max(0.0, min(float(seconds), 55.0)))
        return job

    def cancel(self, job_id):
        job = self.get(job_id)
        if job is None:
            return None
        if job.status in ("queued", "running"):
            job.cancel_event.set()
            job.message = "Abbruch angefordert"
            self._publish(job)
        return job
