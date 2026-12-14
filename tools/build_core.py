#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Build a development or stable Core ZIP from a temporary copy of the full add-on.

Generator and developer code stays in the checkout. Changes to the integration
points below must be reflected in the package recipe before another Core build.
"""
import argparse
import ast
import re
import shutil
import subprocess
import tempfile
import tomllib
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BLENDER = "/Applications/Blender.app/Contents/MacOS/Blender"
EXCLUDED = {
    "backends.py", "discovery.py", "downloads.py", "imaging.py", "lora_triggers.py",
    "setup", "example_backends", "model_templates", "refparts/cutout_birefnet.py",
    "ops/script.py", "ops/generated.py", "ops/face_front.py",
    "viewer/js/models.js", "viewer/js/images.js", "viewer/js/downloads.js",
    "viewer/js/loratrigger.js", "viewer/img/start/project_ai_image_3d.svg",
}
EXTRA_TOOLS = {
    "asset_backends", "asset_generate", "image_models", "image_generate",
    "models_scan", "models_found", "blender_python",
}


class Source:
    def __init__(self, root, name):
        self.path = root / name
        raw = self.path.read_bytes()
        self.crlf = b"\r\n" in raw and b"\n" not in raw.replace(b"\r\n", b"")
        self.text = raw.decode("utf-8").replace("\r\n", "\n")

    def replace(self, old, new=""):
        if self.text.count(old) != 1:
            raise ValueError(f"{self.path.name}: expected a unique marker {old!r}")
        self.text = self.text.replace(old, new)

    def cut(self, start, end, replacement=""):
        if self.text.count(start) != 1:
            raise ValueError(f"{self.path.name}: expected a unique start {start!r}")
        first = self.text.index(start)
        try:
            last = self.text.index(end, first + len(start))
        except ValueError:
            raise ValueError(f"{self.path.name}: missing end {end!r} after {start!r}") from None
        self.text = self.text[:first] + replacement + self.text[last:]

    def save(self):
        if self.path.suffix == ".py":
            ast.parse(self.text, filename=str(self.path))
        self.path.write_bytes((self.text.replace("\n", "\r\n") if self.crlf else self.text).encode("utf-8"))


def core_server(root):
    server = Source(root, "server.py")
    server.replace("import os\n")
    server.cut("Local AI models: models_scan", "Slow work")
    server.replace("(big remesh, imports, generators)", "(big remesh, imports)")
    server.cut("        from .backends import Registry\n", "        from .project import default_root")
    server.cut("        default_backends = ", "        self.host, self.port")
    server.replace("        self.allow_python = bool(allow_python)\n")
    server.cut("        from .imaging import ImageStudio\n", "        self.tools = tools.build(self)")
    server.cut("    # ------------------------------------------------------------ models\n", "    def viewer_url(")
    server.cut("        try:\n            self.images.stop()", "        if self.httpd:")
    server.cut('        if path == "/api/models":\n', '        if path == "/api/analyze":')
    server.cut('        if path == "/api/downloads":\n',
               '        match = re.fullmatch(r"/api/references/(r\\d{4})/parts')
    server.cut('        if path in ("/api/models/scan", "/api/models/bind"):', '        if path == "/api/projects/open-blend":')
    server.replace('        if path.startswith("/api/images"):\n            return self._images_post(path, body)\n')
    server.cut('        if path in ("/api/downloads", "/api/downloads/cancel", "/api/setup/open"):',
               '        project = self.app.project')
    server.cut('        match = re.fullmatch(r"/api/models/bind/', '    def _with_sync(',
               '        self._error(404, "Not found")\n\n')
    server.save()

    init = Source(root, "__init__.py")
    init.replace("        allow_python=prefs.allow_python,\n")
    init.cut("        backends_dir=bpy.path.abspath(prefs.backends_dir)", "    )\n")
    init.cut("    allow_python: bpy.props.BoolProperty(", "    autostart:")
    init.cut("    backends_dir: bpy.props.StringProperty(", "    def draw(self, context):", "\n")
    init.replace('        col.prop(self, "allow_python")\n')
    init.cut("        box = col.box()\n", '        col.label(text="Changes apply')
    init.cut('    "Allow blender_python":', '    "Changes apply', '    "Start with Blender": "Beim Start von Blender starten",\n')
    init.save()


def core_tools(root):
    rt = Source(root, "tools/catalog_runtime.py")
    rt.cut("from .base import", '        Tool(\n            "job_wait"', '''from .base import Tool, WRITE, _job_view


def tools(app, project, summary):
    return [
''')
    rt.cut('        Tool(\n            "blender_python"', '    ]\n')
    rt.replace('"""Tool catalog: Local AI models, generators, background jobs and Blender Python."""',
               '"""Tool catalog: background jobs."""')
    rt.save()
    base = Source(root, "tools/base.py")
    base.cut("def _models(", "def _switch(")
    base.save()
    helpers = Source(root, "tools/helpers.py")
    helpers.replace("bake, retopo, generate", "bake and retopo")
    if helpers.text.count("def _generate(") != 1:
        raise ValueError("missing unique generator helper")
    prefix, _, suffix = helpers.text.partition("def _generate(")
    if any(isinstance(node, (ast.FunctionDef, ast.ClassDef)) for node in ast.parse("def _generate(" + suffix).body[1:]):
        raise ValueError("new top-level definitions after the generator helper")
    helpers.text = prefix.rstrip() + "\n"
    helpers.save()
    ops = Source(root, "blender_ops.py")
    for mod in ("script", "generated", "face_front"):
        ops.replace(f"from .ops import {mod} as _{mod}\n")
        ops.replace(f", _{mod},", ",")
    ops.save()

    alpha = Source(root, "refparts_alpha.py")
    alpha.cut('"""The figure of', "def cache_file(", '"""Read a saved reference silhouette. No model is started in Core."""\n\nimport numpy as np\n\n\n')
    alpha.replace("    project = app.project\n    cached = cache_file(project, rid)", "    cached = cache_file(app.project, rid)")
    alpha.replace('    """BiRefNet mask (H, W) uint8 for the stored reference picture, or (None, why)."""',
                  '    """Read a valid cached mask or let the caller use its color rule."""')
    alpha.text = alpha.text[:alpha.text.index("    key = (str(project.root), rid)")]
    alpha.text += '    return None, "no cached silhouette"\n'
    alpha.save()


def core_viewer(root):
    page = Source(root, "viewer/index.html")
    page.cut('    <div class="wtabs"', '    <div class="projbar">')
    page.cut('          <button type="button" role="tab" data-bd="ai"', '          <button type="button" role="tab" data-bd="mesh"')
    page.cut('        <div class="bdpanel bdai"', '      </section>\n    </main>')
    endpoint = '        <p class="muted">MCP-Endpunkt: <span class="mono" id="mcpUrl"></span></p>\n'
    page.replace('        <dl class="stats" id="stats"></dl>\n', '        <dl class="stats" id="stats"></dl>\n' + endpoint)
    page.replace('Verlauf, Referenzen, Notizen, Netz und KI', 'Verlauf, Referenzen, Notizen und Netz')
    page.cut('  <div class="iws" id="imageWs"', '</div>\n<dialog id="rpDialog"')
    page.cut('    <button type="button" data-start="ai"', '  </div>\n  <div class="start-dlgfoot">')
    page.save()

    for name, lines in {
        "app.js": [
            "import { loadModels } from './js/models.js';",
            "import { restoreWorkspace } from './js/images.js';",
            "loadModels().catch(() => {});", "restoreWorkspace();",
        ],
        "js/state.js": [
            "import { loadDownloads, onDownloadJob } from './downloads.js';",
            "import { loadImages, onImageJob, onProjectImages } from './images.js';",
            "import { loadModels } from './models.js';",
            "  es.addEventListener('images', () => { loadImages().catch(() => {}); if ($('dlWrap').open) loadDownloads(); });",
            "  es.addEventListener('downloads', () => loadDownloads());",
            "    onProjectImages();", "  es.addEventListener('models', () => loadModels().catch(() => {}));",
        ],
        "js/start/actions.js": [
            "import { showTab } from '../bottomdock.js';", "import { setWorkspace } from '../images.js';",
            "  setWorkspace('3d');", "    setWorkspace('3d');", "    if (way === 'ai') showTab('ai');",
        ],
        "js/object-studio.js": [
            "$('objectImage').addEventListener('click', () => document.querySelector('[data-ws=\"image\"]').click());",
        ],
        "js/blendopen.js": [
            "    document.querySelector('[data-ws=\"3d\"]')?.click();  // show the model, not the image studio",
        ],
    }.items():
        source = Source(root, "viewer/" + name)
        for line in lines:
            source.replace("\n" + line + "\n", "\n")
        if name == "js/state.js":
            source.replace(" onImageJob(j); onDownloadJob(j);")
        if name == "js/start/actions.js":
            source.replace("await switchMode(way === 'ai' ? 'watch' : 'full');", "await switchMode('full');")
            source.replace("else await chooseWay(way);", "await chooseWay(way);")
            source.replace(" or 'ai' (the agent works: image and 3D)", "")
        source.save()
    translations = Source(root, "viewer/js/i18n_masks.js")
    translations.replace("  exact: {\n", "  exact: {\n    'Verlauf, Referenzen, Notizen und Netz': 'History, references, notes and mesh',\n")
    translations.save()


def tool_names(source):
    names = set()
    for path in (source / "tools").glob("catalog_*.py"):
        for node in ast.walk(ast.parse(path.read_bytes())):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "Tool":
                name = ast.literal_eval(node.args[0])
                if name in names:
                    raise ValueError(f"duplicate MCP tool {name}")
                names.add(name)
    return names


def check_version(version, stable=False):
    if not stable:
        if not re.fullmatch(r"\d+\.\d+\.\d+-dev\.\d+", version):
            raise ValueError("Use a development version or explicitly pass --stable")
        return
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("--stable requires a version such as 0.43.0")
    manifest = ROOT / "chisel_mcp" / "blender_manifest.toml"
    if tomllib.loads(manifest.read_text(encoding="utf-8"))["version"] != version:
        raise ValueError("Stable version must match the source manifest")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    if not re.search(rf"^## {re.escape(version)}(?: |$)", changelog, re.MULTILINE):
        raise ValueError("Stable version requires a matching changelog section")


def build(version, blender, *, stable=False):
    check_version(version, stable)
    dist = ROOT / "dist"
    filename = f"chisel_mcp-{version}.zip"
    destination = dist / filename
    if destination.exists():
        raise FileExistsError(destination)

    with tempfile.TemporaryDirectory(prefix="chisel-core-build-") as temp:
        scratch = Path(temp)
        source = ROOT / "chisel_mcp"
        addon = scratch / "chisel_mcp"
        shutil.copytree(source, addon, ignore=lambda folder, names: {
            n for n in names if n in {"__pycache__", ".DS_Store"} or
            (Path(folder) / n).relative_to(source).as_posix() in EXCLUDED
        })
        core_server(addon)
        core_tools(addon)
        core_viewer(addon)
        manifest = Source(addon, "blender_manifest.toml")
        full_version = tomllib.loads(manifest.text)["version"]
        manifest.replace(f'version = "{full_version}"', f'version = "{version}"')
        manifest.replace(" on 127.0.0.1, model downloads from Hugging Face", " and viewer on 127.0.0.1")
        manifest.save()

        names = tool_names(addon)
        if len(names) != 60 or names != tool_names(source) - EXTRA_TOOLS:
            raise ValueError("the Core MCP catalog no longer matches its 60-tool contract")
        subprocess.run([blender, "--factory-startup", "--command", "extension", "build",
                        "--source-dir", str(addon), "--output-dir", str(scratch)], check=True)
        with zipfile.ZipFile(scratch / filename) as zip_file:
            files = {n for n in zip_file.namelist() if not n.endswith("/")}
            staged = {p.relative_to(addon).as_posix() for p in addon.rglob("*") if p.is_file()}
            if zip_file.testzip() or files != staged or any(zip_file.read(n) != (addon / n).read_bytes() for n in files):
                raise ValueError("ZIP differs from the staged Core package")
        with (scratch / filename).open("rb") as archive, destination.open("xb") as output:
            shutil.copyfileobj(archive, output)
    return destination


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version", help="Unused package version")
    parser.add_argument("--stable", action="store_true", help="Build the exact stable source version")
    parser.add_argument("--blender", default=BLENDER)
    args = parser.parse_args()
    try:
        print(build(args.version, args.blender, stable=args.stable))
    except ValueError as error:
        parser.error(str(error))
