# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run check() in disposable factory Blender only. Never modifies the scene."""
import base64
import importlib

import bpy


def check(package="chisel_mcp"):
    reg = importlib.import_module(package + ".sculpt_region_mesh")
    assert bpy.app.background
    n = 20
    for kind in ("triangles", "quads", "joined", "all", "branch", "crossing"):
        me = bpy.data.meshes.new("Scratch")
        try:
            dz = .0001
            verts = [(i/n, j/n, z) for z in (0, dz) for j in range(n) for i in range(n)]
            faces = [(a, a+1, a+n+1, a+n) for a in range(n*n) if a%n<n-1 and a//n<n-1]
            faces += [tuple(i+n*n for i in reversed(f)) for f in faces]
            if kind == "joined":
                faces += [(i+1, i, i+n*n, i+1+n*n) for i in range(n-1)]
            if kind == "crossing":
                verts[-n-2] = (.91, .912, -dz)
            if kind == "triangles":
                faces = [t for a,b,c,d in faces for t in ((a,b,c),(a,c,d))]
            me.from_pydata(verts, [], faces)
            me.update()
            tag = me.attributes.new("face-probe", "INT", "FACE")
            for f in me.polygons:
                tag.data[f.index].value = f.index+7
            uv = me.attributes.new("uv-probe", "FLOAT2", "CORNER")
            for i,loop in enumerate(uv.data):
                loop.vector = (i*.01, 1.)
            part = {"masks":[]}
            for sign in (1,-1,0):
                raw = []
                for i, (x,y,z) in enumerate(verts):
                    if not sign:
                        w = 78 if z else 11  # disabled, identifies the sheet
                    elif kind == 'branch':
                        w = 50 if i in (9*n+9,11*n+11) else 0
                    elif kind == 'all':
                        w = 1
                    else:
                        w = 1 if .15<(x-.5)*sign<.34 and .3<y<.7 else 0
                    raw.append(w)
                part["masks"].append(dict(enabled=bool(sign),visible=False,
                    weights=base64.b64encode(bytes(raw)).decode()))
            original = reg.footprint(me,reg.protected(me,part),part)[0]
            before = len(me.polygons)
            try:
                result = reg.rebuild(me,part,26)
            except reg.ToolError as e:
                assert kind in ("all","branch","crossing"), (kind,e)
                assert str(e) == (reg.FULL if kind == "all" else reg.SEAM), (kind,e)
                print("REJECT",kind,str(e))
                continue
            assert kind in ("triangles","quads","joined")
            assert original == reg.footprint(me,reg.protected(me,part),part)[0]
            assert len(me.polygons) != before
            restored = base64.b64decode(part["masks"][-1]["weights"])
            for v in me.vertices:
                if kind=="joined" and v.co.y<.15:
                    continue
                assert abs(v.co.z)<1.e-9 or abs(v.co.z-dz)<1.e-9
                assert restored[v.index] == (78 if v.co.z else 11)
            print("PASS",kind,before,len(me.polygons),result["fixed"],len(result["seam"])//2)
        finally:
            bpy.data.meshes.remove(me)


def check_project(app, package):
    """Run only in an empty factory-startup Chisel throwaway project."""
    from unittest.mock import patch
    def module(name):
        return importlib.import_module(package + "." + name)

    p = app.project
    assert bpy.app.background and not bpy.context.scene.objects and not p.versions()
    reg, preview = module("sculpt_region_mesh"), module("sculpt_preview")
    guard, masks = module("sculpt_guard"), module("sculpt_masks")
    sculpt, versions = module("sculpting"), module("ops.versions")
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4)
    ob = bpy.context.object
    ob.name = "Head"
    me = ob.data
    native = me.attributes.new(".sculpt_mask", "FLOAT", "POINT")
    for v in me.vertices:
        if v.co.z > .94:
            native.data[v.index].value = .125
    tag = me.attributes.new("probe", "INT", "FACE")
    for f in me.polygons:
        tag.data[f.index].value = f.index + 10
    versions.checkpoint(p, "Source", claim=True, thumbnail=False)
    p.set_user_lock(True)

    def request():
        data = sculpt.mesh("Head",p)
        return dict(object="Head", resolution=24, revision=data["revision"],
                    generation=data["savedMasks"]["generation"])

    def sample():
        obj = bpy.data.objects["Head"]
        part = masks._part(masks._read(p),obj)
        return (reg.fingerprint(obj.data), masks._meta(part),
                reg.footprint(obj.data,reg.protected(obj.data,part),part)[0])

    for sign in (1,-1):
        raw = bytes((25 if sign > 0 else 80) if sign*v.co.x > .75 or v.co.z>.96 else 0
                    for v in me.vertices)
        masks.update(app,p,dict(request(), action="save", name=str(sign),
                                weights=base64.b64encode(raw).decode()))
    original = sample()
    before = guard.history(p)
    def prepare():
        req = request()
        result = preview.prepare(app,p,req)
        return dict(req,ticket=result["ticket"]), result

    def accept(req):
        return guard.checked_write(app,p,"Head",req["revision"],preview.commit,"Head",req)

    def reject(req, error=reg.ToolError):
        try:
            accept(req)
        except error:
            assert guard.history(p) == before
        else:
            raise AssertionError("Unexpected write")

    req, _ = prepare()
    preview.cancel(p,req["ticket"])
    reject(req)
    req, _ = prepare()
    reject(dict(req,resolution=32))
    req, _ = prepare()
    me.attributes["probe"].data[0].value += 1
    reject(req)
    me.attributes["probe"].data[0].value -= 1
    req, _ = prepare()
    mid = masks._part(masks._read(p),ob)["active"]
    for _ in range(2):
        masks.update(app,p,dict(request(),action="visible",id=mid))
    reject(req)
    req, _ = prepare()
    path = p.root / masks.FILE
    saved = path.read_bytes()
    with patch.object(preview,"checkpoint",side_effect=RuntimeError("Injected failure")):
        reject(req,RuntimeError)
    assert saved == path.read_bytes() and original == sample() and ob.data == me
    req, result = prepare()
    response = accept(req)
    after = sample()
    data = sculpt.mesh("Head",p)
    assert result["verts"] == data["verts"] and result["tris"] == data["tris"]
    assert after[0] != original[0] and after[1:] == original[1:]
    assert len(guard.history(p)[1]) == 2
    versions.version_restore(p,before[0])
    assert sample() == original
    versions.version_restore(p,response["version"])
    assert sample() == after
    print("PASS cancel, stale, failure, apply, undo and redo", result["faces"],result["fixed"])
