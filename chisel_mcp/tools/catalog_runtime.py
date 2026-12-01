# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Tool catalog: Local AI models, generators, background jobs and Blender Python."""

from .base import Tool, VEC3, WRITE, _job_view, _models, _ops
from .helpers import _generate


def _image_job(app, a):
    from ..blender_ops import ToolError

    try:
        job, params = app.images.generate({k: v for k, v in a.items() if k != "reference_comment"},
                                          reference_comment=a.get("reference_comment"))
    except ValueError as error:
        raise ToolError(str(error)) from None
    return {"job_id": job.id, "status": job.status, "params": params,
            "next": f"Call job_wait with job_id '{job.id}'; the result has the image id and path."}


def tools(app, project, summary):
    return [
        Tool(
            "models_scan", "Scan for local models",
            "Search folders/drives for known local AI models (3D generators like TripoSR, TRELLIS, Stable Fast 3D, "
            "Hunyuan3D; helpers like BiRefNet, SDXL, Ollama). Only fingerprints are reported, never a file list. "
            "Runs as a job; then models_found. Ask the person which drives to scan.",
            {"properties": {
                "roots": {"type": "array", "items": {"type": "string"}, "minItems": 1,
                          "description": "e.g. ['D:\\\\'] or ['D:\\\\AI', 'E:\\\\Models']"},
                "max_depth": {"type": "integer", "minimum": 1, "maximum": 12, "default": 7},
                "time_limit": {"type": "number", "minimum": 5, "maximum": 600, "default": 120},
            }, "required": ["roots"]},
            lambda a: _models(app, "scan", a), direct=True,
        ),
        Tool(
            "models_found", "Found models",
            "Result of the last model scan with status per model: bound (usable as backend), bindable (the "
            "person can connect it in the viewer under Generatoren), blocked (license/region), helper, "
            "unsupported. You cannot bind models yourself: ask the person to click 'Anbinden'.",
            {}, lambda a: _models(app, "found", a), direct=True,
        ),
        Tool(
            "asset_backends", "List 3D generators",
            "3D generators you may use (local models and cloud APIs), with inputs (text/image), VRAM, typical "
            "duration and license. Backends blocked by license/region are not listed. Check `available`.",
            {}, lambda a: {"backends": app.backends.listing(), "region": app.backends.region}, direct=True,
        ),
        Tool(
            "asset_generate", "Generate 3D model",
            "Generate a mesh with a 3D generator and import it into the scene as ONE checkpoint. Always runs as a "
            "job: returns a job_id, then poll job_wait. Give a detailed prompt (object, style, proportions, "
            "single object, no ground) or an image (reference_id from references_list, or a local image_path). "
            "The result is scaled to `height` meters, put on the ground and centered at `location`.",
            {"properties": {
                "backend": {"type": "string", "description": "id from asset_backends"},
                "prompt": {"type": "string"},
                "reference_id": {"type": "string", "pattern": "^r\\d{4}$"},
                "image_path": {"type": "string"},
                "image_id": {"type": "string", "pattern": "^i\\d{4}$", "description": "picture from image_generate"},
                "sheet": {"type": "boolean", "default": False,
                          "description": "the image is a view sheet (front, side, back ... side by side, front "
                                         "leftmost): the backend splits it and uses all views. Only backends with "
                                         "'views' in asset_backends. Much better backs and profiles WHEN the views "
                                         "agree; look at the sheet first: if they contradict each other (different "
                                         "parts or counts), the mesh tears; then use sheet=false (front only). "
                                         "Reliable for characters and creatures; for flat or long objects "
                                         "(weapons, tools, shields) one clean side profile without a sheet works "
                                         "better."},
                "extra_image_ids": {"type": "array", "items": {"type": "string", "pattern": "^i\\d{4}$"},
                                    "maxItems": 5, "description": "more views of the same object (main image = "
                                    "front)"},
                "extra_reference_ids": {"type": "array", "items": {"type": "string", "pattern": "^r\\d{4}$"},
                                        "maxItems": 5, "description": "more views as project references"},
                "name": {"type": "string", "default": "Generated"},
                "height": {"type": "number", "exclusiveMinimum": 0},
                "location": dict(VEC3, description="ground point; without it the model is placed to the right (+X) "
                                 "of what is already in the scene, never on top of it"),
                "seed": {"type": "integer", "default": 0},
                "colors": {"type": "boolean", "default": True,
                           "description": "false = shape only (texture later with texture_project)"},
                "quality": {"type": "string", "enum": ["draft", "normal", "high"], "default": "normal",
                            "description": "draft = fast check, high = finer geometry (slower, more VRAM)"},
            }, "required": ["backend"]},
            lambda a: _generate(app, a),
            annotations={"readOnlyHint": False, "destructiveHint": False, "openWorldHint": True},
            write=True, direct=True,
        ),
        Tool(
            "image_models", "List image models",
            "Stable Diffusion models, LoRAs and embeddings for image_generate (through the person's local ComfyUI), "
            "each with its base (sdxl / sd15 / sd2: LoRAs and embeddings only work with a model of the same base), "
            "license, each LoRA's trigger_words (put them into the prompt when you use the LoRA; trigger_source says where they come from: own = typed by the person, civitai = the creator's official words, file, guess = read from the training captions, may be wrong) and common training tags, each model's sampler preset (steps per quality, cfg, sampler: Lightning/"
            "Turbo models need few steps and low cfg), the sizes per base, plus the person's last settings in the viewer's Image tab and the latest "
            "pictures of this project. `runtime` says where ComfyUI runs (wsl or windows), `address` where Chisel "
            "reaches it and why. If bound is false, ask the person to click 'Connect ComfyUI' there; without "
            "ComfyUI they can run setup\\chisel_setup.cmd in the add-on folder (works with or without WSL). "
            "`downloads` lists the tested free models (FLUX.2 klein, BiRefNet, SDXL Base) and whether they are "
            "present; if one is missing, tell the person they can load it in the viewer under Image -> \'Load "
            "models\' (they accept the license there; you cannot start downloads).",
            {}, lambda a: dict(app.images.status(), settings=app.images.settings(),
                               recent=app.images.history(8), downloads=app.downloads.summary()), direct=True,
        ),
        Tool(
            "image_generate", "Generate image",
            "Make a picture from a text prompt with a local Stable Diffusion model (+ LoRAs), e.g. a concept or "
            "a clean front view to feed asset_generate (then pass image_id). Runs as a job: returns job_id, then "
            "job_wait; the result has image id, file path, seed and all settings. Shares the GPU with the 3D "
            "generators (one at a time). For 3D input: one object, whole and centered, plain background, and the "
            "view that shows the shape best: front view for most things, a straight side profile for flat or long "
            "objects (weapons, tools, shields). Name exact counts of parts (e.g. 'exactly two wheels'). FLUX.2 "
            "klein follows view and part counts most closely; other models (e.g. DreamShaper) look nicer but pick "
            "their own angle, add shadows and invent parts: fine for concepts. Pass reference_comment to also add "
            "the picture as a project reference.",
            {"properties": {
                "prompt": {"type": "string"},
                "negative": {"type": "string", "description": "what must not be in the picture"},
                "model": {"type": "string", "description": "name from image_models (default: the person's choice)"},
                "loras": {"type": "array", "maxItems": 6, "items": {"type": "object", "properties": {
                    "name": {"type": "string"},
                    "strength": {"type": "number", "minimum": -2, "maximum": 2, "default": 0.8}},
                    "required": ["name"], "additionalProperties": False}},
                "width": {"type": "integer", "minimum": 256, "maximum": 2048},
                "height": {"type": "integer", "minimum": 256, "maximum": 2048},
                "seed": {"type": "integer", "default": 0, "description": "0 = random"},
                "quality": {"type": "string", "enum": ["draft", "normal", "high"], "default": "normal"},
                "cfg": {"type": "number", "minimum": 1, "maximum": 20,
                        "description": "default from the model's preset (Lightning/Turbo ~2, standard 6.5-7)"},
                "steps": {"type": "integer", "minimum": 1, "maximum": 100,
                          "description": "overrides the quality's step count"},
                "sampler": {"type": "string", "enum": ["dpmpp_2m", "dpmpp_2m_sde", "dpmpp_sde", "dpmpp_3m_sde",
                                                       "euler", "euler_ancestral", "lcm", "ddim", "uni_pc"]},
                "scheduler": {"type": "string", "enum": ["karras", "normal", "sgm_uniform", "exponential", "simple"]},
                "clip_skip": {"type": "integer", "minimum": 1, "maximum": 4, "description": "1 = off; 2 for many "
                              "SD 1.5 anime/concept models"},
                "embeddings": {"type": "array", "maxItems": 6, "description": "textual inversions, e.g. a "
                               "turnaround embedding in the prompt or a negative embedding", "items": {
                                   "type": "object", "properties": {
                                       "name": {"type": "string"},
                                       "strength": {"type": "number", "minimum": 0.1, "maximum": 2, "default": 1},
                                       "target": {"type": "string", "enum": ["prompt", "negative"],
                                                  "default": "prompt"}},
                                   "required": ["name"], "additionalProperties": False}},
                "sheet": {"type": "boolean", "default": False,
                          "description": "make a view sheet (front, side, back side by side on a wide picture); "
                                         "then asset_generate(image_id, sheet=true) uses all views. FLUX.2 klein "
                                         "keeps the views consistent best. Made for characters and creatures; "
                                         "for flat or long objects the views contradict each other (use one side "
                                         "profile instead). Also good as inspiration for any shape."},
                "reference_comment": {"type": "string"},
            }, "required": ["prompt"]},
            lambda a: _image_job(app, a),
            annotations={"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False}, direct=True,
        ),
        Tool(
            "job_wait", "Wait for job",
            "Wait up to `seconds` (max 55) for a background job and return its state; returns at once when the "
            "job finishes. Use long waits (default 45): a 2-minute generator then needs ~3 calls instead of 15+.",
            {"properties": {"job_id": {"type": "string"},
                            "seconds": {"type": "number", "minimum": 0, "maximum": 55, "default": 45}},
             "required": ["job_id"]},
            lambda a: _job_view(app, app.jobs.wait(a["job_id"], a.get("seconds", 45)), a["job_id"]),
            direct=True, repeatable=True,
        ),
        Tool(
            "job_status", "Job status",
            "Current state of one background job (no waiting), or all recent jobs when job_id is omitted.",
            {"properties": {"job_id": {"type": "string"}}},
            lambda a: _job_view(app, app.jobs.get(a["job_id"]), a["job_id"]) if a.get("job_id")
            else {"jobs": app.jobs.list()},
            direct=True, repeatable=True,
        ),
        Tool(
            "job_cancel", "Cancel job",
            "Request cancellation. Generator jobs stop; a Blender step already running finishes first.",
            {"properties": {"job_id": {"type": "string"}}, "required": ["job_id"]},
            lambda a: _job_view(app, app.jobs.cancel(a["job_id"]), a["job_id"]),
            annotations=WRITE, direct=True,
        ),
        Tool(
            "blender_python", "Run Blender Python",
            "Run arbitrary Python in Blender (bpy, C, D, Vector, np available; set `result` to return a value). "
            "Only for things the other tools cannot do.",
            {"properties": {"code": {"type": "string"}}, "required": ["code"]},
            lambda a: _ops().run_python(a["code"]), write=True,
            annotations={"readOnlyHint": False, "destructiveHint": True, "openWorldHint": True},
            checkpoint_label=lambda a: "Python script", enabled=app.allow_python,
        ),
    ]
