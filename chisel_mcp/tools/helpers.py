# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Work behind some tools: jobs (bake, retopo, generate), references, models, project switch."""

from .. import dispatch
from .base import LOCKED, _ops


def _bake_job(app, a):
    """normal_bake as a job: UV + copies in Blender, bake in its own process, material in Blender"""
    from .. import dispatch, normal_bake
    from ..blender_ops import ToolError

    def prepare():
        if app.project.user_lock:
            raise ToolError(LOCKED)
        low, high = normal_bake.resolve(a["object"], a.get("source"))
        return normal_bake.prepare(low, high, a.get("size", 2048), 16, a.get("extrusion"))

    def worker(job):
        app.jobs.update(job, 0.05, "UV layout and copies for baking")
        state = dispatch.call(prepare, timeout=900)
        try:
            return state, normal_bake.run_bake(state, a.get("timeout", 600), cancel=job.cancel_event.is_set,
                                               progress=lambda p, m: app.jobs.update(job, p, m))
        except BaseException:
            normal_bake.cleanup(state)
            if job.cancel_event.is_set():
                from ..jobs import JobCancelled
                raise JobCancelled() from None
            raise

    def main(job, interim):
        state, png = interim
        try:
            if app.project.user_lock:
                raise ToolError(LOCKED)
            app.jobs.update(job, 0.9, "Normal-Map ins Material")
            result = normal_bake.finish(state, png, app.project.root / "textures", a.get("strength", 1.0),
                                        a.get("hide_source"))
        finally:
            normal_bake.cleanup(state)
        meta = _ops().checkpoint(app.project, f"Normal map: {a['object']}", tool="normal_bake")
        return dict(result, version=meta["id"])

    job = app.jobs.submit("normal_bake", f"Normal-Map {a['object']}", worker=worker, main=main)
    return {"job_id": job.id, "status": job.status,
            "next": f"Call job_wait with job_id '{job.id}' until status is done or failed."}


def _retopo_job(app, a):
    """part_retopo as a job: prepare in Blender, QuadriFlow in its own process, finish in Blender"""
    from .. import dispatch, retopo
    from ..blender_ops import ToolError

    def prepare():
        if app.project.user_lock:
            raise ToolError(LOCKED)
        retopo.ensure_object_mode()
        obj = retopo.get_object(a["object"], mesh=True)
        name = a.get("name") or f"{obj.name}_retopo"
        if name in __import__("bpy").data.objects:
            raise ToolError(f"An object '{name}' exists already: pass another name or delete it")
        return retopo.prepare(obj, a.get("density"), a.get("ramp", 0.04), a.get("sharp_borders", True),
                              target_faces=a.get("target_faces", 5000), adaptive=a.get("adaptive", 0.0))

    def worker(job):
        app.jobs.update(job, 0.05, "Preparing the mesh (smooth borders, splinters, density)")
        state = dispatch.call(prepare, timeout=900)
        try:
            return state, retopo.run_quadriflow(
                state, a.get("target_faces", 5000), a.get("sharp_borders", True), a.get("timeout", 180),
                cancel=job.cancel_event.is_set, progress=lambda p, m: app.jobs.update(job, p, m))
        except BaseException:
            retopo.cleanup(state)
            if job.cancel_event.is_set():
                from ..jobs import JobCancelled
                raise JobCancelled() from None
            raise

    def main(job, interim):
        state, (co, lt, lv) = interim
        try:
            if app.project.user_lock:
                raise ToolError(LOCKED)
            app.jobs.update(job, 0.9, "Transferring to the original shape and the parts")
            result = retopo.finish(state, co, lt, lv, a.get("name"))
        finally:
            retopo.cleanup(state)
        meta = _ops().checkpoint(app.project, f"Retopology: {a['object']}", tool="part_retopo")
        return dict(result, version=meta["id"])

    job = app.jobs.submit("part_retopo", f"Retopologie {a['object']}", worker=worker, main=main)
    return {"job_id": job.id, "status": job.status,
            "next": f"Call job_wait with job_id '{job.id}' until status is done or failed."}


def _ref_view(ref):
    out = {k: ref.get(k) for k in ("id", "comment", "view", "object", "author", "width", "height", "created")}
    if ref.get("parts"):  # parts marked in the picture (reference_parts_get)
        out["parts"] = sorted({p["label"] for p in ref["parts"].get("parts", [])})
    return out


def _ref_image(project, rid):
    import base64
    from ..blender_ops import ToolError

    ref = project.reference(rid)
    path = project.reference_file(rid)
    if ref is None or path is None:
        raise ToolError(f"Reference '{rid}' not found. Use references_list.")
    return _ref_view(ref), base64.b64encode(path.read_bytes()).decode("ascii")


def _generate(app, a):
    import time
    from pathlib import Path
    from ..backends import BackendError
    from ..blender_ops import ToolError

    try:
        backend = app.backends.get(a["backend"])
    except BackendError as error:
        raise ToolError(str(error)) from None
    prompt = (a.get("prompt") or "").strip()
    image = None
    if a.get("reference_id"):
        image = app.project.reference_file(a["reference_id"])
        if image is None:
            raise ToolError(f"Reference '{a['reference_id']}' not found")
    elif a.get("image_id"):
        image = app.images.image_file(a["image_id"])
        if image is None:
            raise ToolError(f"Image '{a['image_id']}' not found (image_generate history: image_models)")
    elif a.get("image_path"):
        image = a["image_path"]
        if not __import__("os").path.isfile(image):
            raise ToolError(f"Image not found: {image}")
    inputs = backend.spec.get("inputs", [])
    if image and "image" not in inputs:
        raise ToolError(f"{backend.id} does not take images (inputs: {inputs})")
    if not image and "text" not in inputs:
        raise ToolError(f"{backend.id} needs an image: pass reference_id or image_path")
    if not image and not prompt:
        raise ToolError("Give a prompt or an image")
    extra = []  # more views of the same object (side, back ...), front stays the main image
    for iid in a.get("extra_image_ids") or []:
        path = app.images.image_file(iid)
        if path is None:
            raise ToolError(f"Image '{iid}' not found")
        extra.append(str(path))
    for rid in a.get("extra_reference_ids") or []:
        path = app.project.reference_file(rid)
        if path is None:
            raise ToolError(f"Reference '{rid}' not found")
        extra.append(str(path))
    sheet = bool(a.get("sheet"))
    views = backend.spec.get("views") or {}
    if (extra or sheet) and not views:
        raise ToolError(f"{backend.id} takes one image only (no extra views, no view sheets). "
                        "Backends with 'views' in asset_backends do.")
    if not image and (extra or sheet):
        raise ToolError("extra views and sheet need an image")
    if extra and sheet:
        raise ToolError("Use either sheet (one picture with views side by side) or extra views, not both")
    if len(extra) + 1 > views.get("max_images", 6):
        raise ToolError(f"{backend.id} takes at most {views.get('max_images', 6)} views")
    name = a.get("name") or "Generated"
    out_dir = app.project.root / "generated" / f"{time.strftime('%Y%m%d-%H%M%S')}_{backend.id}"
    out_dir.mkdir(parents=True, exist_ok=True)
    normalize = {"ground": True, "center": True}
    if a.get("height"):
        normalize["height"] = a["height"]

    def worker(job):
        job.want_colors = a.get("colors", True)
        job.extra_images, job.sheet = extra, sheet
        try:
            return backend.run(job, lambda p, m: app.jobs.update(job, p, m), prompt, image, out_dir,
                               a.get("seed", 0), a.get("quality", "normal"))
        except BackendError as error:
            if job.cancel_event.is_set():
                from ..jobs import JobCancelled
                raise JobCancelled() from None
            raise RuntimeError(str(error)) from None

    def main(job, model_path):
        ops = _ops()
        if app.project.user_lock:
            raise ToolError(LOCKED)
        app.jobs.update(job, 0.95, "Import in Blender")
        imported = ops.file_import(str(model_path), normalize)
        prepared = Path(model_path).parent / "input_prepared.png"
        facing = None
        if prepared.is_file():
            app.jobs.update(job, 0.96, "Richte Vorderseite aus")
            facing = ops.face_front(imported["imported"], prepared, Path(model_path).parent)
        result = ops.adopt_generated(imported["imported"], name, a.get("location"),
                                     source_image=str(prepared) if prepared.is_file() else None)
        if facing:
            result["facing"] = facing
            result["hint"] = ("Front already turned to -Y by matching the input image. Do NOT rotate by eye. "
                              + ("" if facing.get("confident") else "Match was not confident: check one front+side render."))
        meta = ops.checkpoint(app.project, f"Generated: {name} ({backend.id})", tool="asset_generate")
        return dict(result, version=meta["id"], file=str(model_path), backend=backend.id)

    label = f"Generating {name} with {backend.info().get('name', backend.id)}"
    job = app.jobs.submit("asset_generate", label, worker=worker, main=main)
    return {"job_id": job.id, "status": job.status, "backend": backend.id,
            "typical_seconds": backend.spec.get("typical_seconds"),
            "next": f"Call job_wait with job_id '{job.id}' until status is done or failed."}
