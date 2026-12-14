# SPDX-License-Identifier: AGPL-3.0-or-later
"""Isolated Blender demo of an editable Y-strand. Run via the CLI in a scratch directory.

Inside the demo .blend: move point/handle empties, edit Radius, run this Text to rebuild.
No auto-run, registration, add-on dependency, or edits to the sculpt base.
"""

import bpy
import bmesh
import hashlib
import json
import numpy as np
from pathlib import Path
import sys
from mathutils import Vector
from mathutils.bvhtree import BVHTree

if "strand_mesher.py" in bpy.data.texts:
    iso_mesh = bpy.data.texts["strand_mesher.py"].as_module().iso_mesh
else:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "chisel_mcp"))
    from strand_mesher import iso_mesh


BASE = "Sculpt-Kugel · Referenz"
STRAND = "Y-Ader · Mesh"
GRAPH = "Y-Ader · Kontrolle"
GRIPS = "Y-Ader · Griffe"
HOVER = 1.004
PITCH = 0.014


def front(x, z):
    return (x, -(1 - x*x - z*z) ** 0.5, z)


def cubic(p, t):
    s = 1 - t
    return s**3*p[0] + 3*s*s*t*p[1] + 3*s*t*t*p[2] + t**3*p[3]


def split(p, t):
    a, b, c = (1-t)*p[:-1] + t*p[1:]
    d, e = (1-t)*np.array([a,b]) + t*np.array([b,c])
    q = (1-t)*d + t*e
    return np.array([p[0],a,d,q]), np.array([q,e,c,p[3]])


def project(centers, surface):
    return HOVER * centers / np.linalg.norm(centers, axis=-1, keepdims=True) if surface else centers


def sample(edges, points, surface, step=0.009):
    result = []
    for a, b, out, into in edges:
        p = np.array([points[a][0], out, into, points[b][0]])
        arc_bound = np.linalg.norm(np.diff(p, axis=0), axis=1).sum()
        t = np.linspace(0, 1, max(12, int(arc_bound * 2 / step) + 1))[:, None]
        radii = (1-t)*points[a][1] + t*points[b][1]
        result.append(np.hstack((project(cubic(p,t),surface), radii)))
    return result


def empty(name, xyz, obj_type, size, collection):
    obj = bpy.data.objects.new(name, None)
    collection.objects.link(obj)
    obj.location = xyz
    obj.empty_display_type = obj_type
    obj.empty_display_size = size
    obj.show_in_front = True
    return obj


def install_controls(points, edges, surface):
    scene = bpy.context.scene
    graph = empty(GRAPH, (0, 0, 0), "PLAIN_AXES", 0.001, scene.collection)
    graph.hide_set(True)
    graph["Sphere projection"] = surface
    collection = bpy.data.collections.new(GRIPS)
    scene.collection.children.link(collection)
    for name, (pos, radius) in points.items():
        obj = empty(name, pos, "SPHERE", 0.022, collection)
        obj["Radius"] = radius
        obj.id_properties_ui("Radius").update(min=0.01, max=0.20, precision=4)
    table = []
    for a, b, out, into in edges:
        h1 = empty(f"{a} → {b} · Griff 1", out, "CIRCLE", 0.026, collection)
        h2 = empty(f"{a} → {b} · Griff 2", into, "CIRCLE", 0.026, collection)
        table.append([a, b, h1.name, h2.name])
    graph["Edges"] = json.dumps(table, ensure_ascii=False)


def controls():
    graph = bpy.data.objects[GRAPH]
    links = json.loads(graph["Edges"])
    points = {name:(tuple(bpy.data.objects[name].location), float(bpy.data.objects[name]["Radius"]))
              for link in links for name in link[:2]}
    edges = [(a, b, tuple(bpy.data.objects[h1].location), tuple(bpy.data.objects[h2].location))
             for a,b,h1,h2 in links]
    return points, edges, bool(graph["Sphere projection"])


def rebuild():
    points, edges, surface = controls()
    samples = sample(edges, points, surface)
    verts, faces = iso_mesh(np.concatenate(samples), PITCH)
    mesh = bpy.data.meshes.new(STRAND)
    mesh.from_pydata(verts, [], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.get(STRAND)
    if obj is None:
        obj = bpy.data.objects.new(STRAND, mesh)
        bpy.context.scene.collection.objects.link(obj)
    else:
        previous = obj.data
        for material in previous.materials:
            mesh.materials.append(material)
        obj.data = mesh
        bpy.data.meshes.remove(previous)
    obj.color = (0.53, 0.13, 0.075, 1)
    for poly in mesh.polygons:
        poly.use_smooth = True
    return samples


def health(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    unseen = set(bm.verts)
    components = 0
    while unseen:
        components += 1
        queue = [unseen.pop()]
        while queue:
            v = queue.pop()
            for edge in v.link_edges:
                other = edge.other_vert(v)
                if other in unseen:
                    unseen.remove(other)
                    queue.append(other)
    result = dict(vertices=len(bm.verts), faces=len(bm.faces), components=components,
                  boundary=sum(e.is_boundary for e in bm.edges),
                  nonmanifold=sum(not e.is_manifold for e in bm.edges),
                  nonmanifold_vertices=sum(not v.is_manifold for v in bm.verts),
                  orientation_errors=sum(e.is_manifold and not e.is_contiguous for e in bm.edges),
                  degenerate=sum(f.calc_area() <= 1e-12 for f in bm.faces),
                  signed_volume=bm.calc_volume(signed=True))
    bm.free()
    mesh.calc_loop_triangles()
    verts = [v.co.copy() for v in mesh.vertices]
    tris = [tuple(t.vertices) for t in mesh.loop_triangles]
    tree = BVHTree.FromPolygons(verts, tris, all_triangles=True)
    result["nonadjacent_intersections"] = sum(
        a < b and not set(tris[a]).intersection(tris[b]) for a,b in tree.overlap(tree))
    return result


def skin(samples):
    verts, radii, edges, ends = [], [], [], {}
    for branch in samples:
        ids = []
        for row in branch:
            pos = tuple(map(float, row[:3]))
            if pos not in ends:
                ends[pos] = len(verts)
                verts.append(pos)
                radii.append(float(row[3]))
            ids.append(ends[pos])
        edges.extend(zip(ids, ids[1:]))
    mesh = bpy.data.meshes.new("Skin-Vergleich")
    mesh.from_pydata(verts, edges, [])
    obj = bpy.data.objects.new("Skin-Vergleich", mesh)
    bpy.context.scene.collection.objects.link(obj)
    mod = obj.modifiers.new("Blender Skin", "SKIN")
    for data,r in zip(mesh.skin_vertices[0].data, radii):
        data.radius = (r,r)
    mesh.skin_vertices[0].data[0].use_root = True
    obj_eval = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    result = health(obj_eval.to_mesh())
    obj_eval.to_mesh_clear()
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return result


def fixture():
    p = np.array([front(-0.12,-0.66), front(-0.45,-0.20), front(0.25,0.24), front(0.44,0.60)])
    t = 0.53
    left,right = split(p,t)
    radius0, radius1 = 0.094, 0.029
    junction_radius = (1-t)*radius0 + t*radius1
    points = {"01 Stamm":(p[0],radius0), "02 Gabel":(left[3],junction_radius),
              "03 Spitze rechts":(p[3],radius1), "04 Spitze links":(front(-0.53,0.44),0.041)}
    edges = [("01 Stamm","02 Gabel",left[1],left[2]), ("02 Gabel","03 Spitze rechts",right[1],right[2]),
             ("02 Gabel","04 Spitze links",front(-0.20,0.08),front(-0.33,0.36))]
    params = np.linspace(0,1,501)[:,None]
    split_path = np.vstack((cubic(left,params[params[:,0]<=t]/t),
                            cubic(right,(params[params[:,0]>t]-t)/(1-t))))
    u = params[:,0]
    rs = np.where(u<=t, radius0+(junction_radius-radius0)*u/t,
                  junction_radius+(radius1-junction_radius)*(u-t)/(1-t))
    return points,edges,dict(split_path_error=float(np.max(np.linalg.norm(project(split_path,True)
                      -project(cubic(p,params),True),axis=1))),
                      split_radius_error=float(np.max(abs(rs-(radius0+(radius1-radius0)*u)))))


def base_hash():
    mesh = bpy.data.objects[BASE].data
    data = json.dumps([[tuple(v.co) for v in mesh.vertices],[tuple(p.vertices) for p in mesh.polygons]])
    return hashlib.sha256(data.encode()).hexdigest()


def make_camera():
    bpy.ops.object.camera_add(location=(0.23,-4.2,0.24))
    cam = bpy.context.object
    cam.rotation_euler = ((Vector((0,-0.27,0)) - cam.location).to_track_quat("-Z","Y")).to_euler()
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 2.36
    scene = bpy.context.scene
    scene.camera = cam
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 14
    scene.render.resolution_x = 720
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 4
    scene.world = bpy.data.worlds.new("Studio · Welt")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (0.13,0.15,0.18,1)
    background.inputs["Strength"].default_value = 0.6
    for location, energy, size in [((-2,-3,4),420,4), ((3,-1,1.2),170,3)]:
        bpy.ops.object.light_add(type="AREA", location=location)
        light = bpy.context.object
        light.rotation_euler = (-light.location).to_track_quat("-Z","Y").to_euler()
        light.data.energy, light.data.shape, light.data.size = energy,"DISK",size


def clay(obj, name, color):
    if not obj.data.materials:
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = color
        mat.use_nodes = True
        node = mat.node_tree.nodes.get("Principled BSDF")
        node.inputs["Base Color"].default_value = color
        node.inputs["Roughness"].default_value = 0.48
        obj.data.materials.append(mat)


def render(out, name):
    bpy.context.scene.render.filepath = str(out / name)
    bpy.ops.render.render(write_still=True)


def compare_tips(samples):
    """Measure the mesh section normal to each curve, 0.02 units before its endpoint."""
    bm = bmesh.new()
    bm.from_mesh(bpy.data.objects[STRAND].data)
    measured = []
    for rows in samples[1:]:
        arc = np.cumsum(np.linalg.norm(np.diff(rows[::-1,:3], axis=0),axis=1))
        k = max(1,len(rows)-2-int(np.searchsorted(arc,0.02)))
        center = Vector(rows[k,:3])
        normal = Vector(rows[k+1,:3]-rows[k-1,:3]).normalized()
        section = []
        for edge in bm.edges:
            a,b = [v.co for v in edge.verts]
            da,db = (a-center).dot(normal),(b-center).dot(normal)
            if da*db < 0:
                r = (a.lerp(b,da/(da-db))-center).length
                if r < 1.7*rows[k,3]:
                    section.append(r)
        measured.append({"target_radius":float(rows[k,3]), "median_radius":float(np.median(section)),
                         "section_points":len(section)})
    bm.free()
    return measured


def sharp_case():
    points = {"root": ((0, 0, -0.58), 0.10), "fork": ((0, 0, 0), 0.069),
              "left": ((-0.40, 0.04, 0.27), 0.025), "right": ((0.32, 0.15, 0.22), 0.055)}
    edges = [("root", "fork", (0,0,-0.4), (0,0,-0.12)),
             ("fork","left",(-0.09,0,0.008),(-0.29,0.04,0.20)),
             ("fork","right",(0.10,0.03,0.012),(0.21,0.11,0.21))]
    verts, faces = iso_mesh(np.concatenate(sample(edges, points, False)), PITCH)
    mesh = bpy.data.meshes.new("Scharfe freie Gabel")
    mesh.from_pydata(verts,[],faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    result = health(mesh)
    bpy.data.meshes.remove(mesh)
    return result


def assert_clean(result):
    assert result["components"] == 1 and result["signed_volume"] > 0, result
    for key in ("boundary", "nonmanifold", "nonmanifold_vertices", "orientation_errors",
                "degenerate", "nonadjacent_intersections"):
        assert result[key] == 0, (key, result)


def proof(out, with_renders=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=192, ring_count=96)
    base = bpy.context.object
    base.name = BASE
    for face in base.data.polygons:
        face.use_smooth = True
    clay(base,"Grauer Ton",(0.25,0.28,0.31,1))
    points,edges,report = fixture()
    install_controls(points,edges,True)
    before = rebuild()
    baseline = base_hash()
    report["baseline_mesh"] = health(bpy.data.objects[STRAND].data)
    # Compare the native Skin operator on the same shared polyline, at a lower sampling rate.
    report["skin"] = skin([branch[np.r_[np.arange(0,len(branch)-1,8),len(branch)-1]] for branch in before])
    report["before_tip_sections"] = compare_tips(before)
    make_camera()
    clay(bpy.data.objects[STRAND],"Kupferner Strang",(0.49,0.095,0.047,1))
    bpy.ops.wm.save_as_mainfile(filepath=str(out/"Y-Ader-vorher.blend"))
    obj = bpy.data.objects["04 Spitze links"]
    obj.location = front(-0.72,0.29)
    obj["Radius"] = 0.025
    after = rebuild()
    clay(bpy.data.objects[STRAND],"Kupferner Strang",(0.49,0.095,0.047,1))
    report["unmodified_edges_exact"] = all(np.array_equal(a,b) for a,b in zip(before[:2],after[:2]))
    report["surface_center_max_error"] = float(np.max(abs(np.linalg.norm(np.concatenate(after)[:,:3],axis=1)-HOVER)))
    bvh = BVHTree.FromPolygons([v.co for v in base.data.vertices],[tuple(p.vertices) for p in base.data.polygons])
    report["distance_to_base_mesh_range"] = [float(fn(bvh.find_nearest(Vector(p))[3] for p in np.concatenate(after)[:,:3]))
                                            for fn in (min,max)]
    report["after_mesh"] = health(bpy.data.objects[STRAND].data)
    report["after_tip_sections"] = compare_tips(after)
    report["base_unchanged"] = base_hash()==baseline
    for filename in ("sculpt_strand_demo.py","strand_mesher.py"):
        path = Path(__file__).resolve().parent / filename
        if filename == "strand_mesher.py":
            path = Path(__file__).resolve().parents[1] / "chisel_mcp" / filename
        bpy.data.texts.load(str(path))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                view = area.spaces.active.region_3d
                if view:
                    view.view_rotation = bpy.context.scene.camera.rotation_euler.to_quaternion()
                    view.view_location = (0,-0.30,0)
                    view.view_distance = 3.5
    bpy.ops.wm.save_as_mainfile(filepath=str(out/"Y-Ader.blend"))
    saved = controls()
    bpy.ops.wm.open_mainfile(filepath=str(out/"Y-Ader.blend"))
    report["controls_roundtrip_exact"] = controls() == saved
    report["rebuild_roundtrip_exact"] = all(np.array_equal(a,b) for a,b in zip(after,rebuild()))
    report["base_after_reload_unchanged"] = base_hash() == baseline
    report["sharp_free_fork"] = sharp_case()
    for key in ("baseline_mesh","after_mesh","sharp_free_fork"):
        assert_clean(report[key])
    (out/"Messwerte.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2), flush=True)
    if with_renders:
        previews(out)


def previews(out):
    bpy.ops.wm.open_mainfile(filepath=str(out/"Y-Ader-vorher.blend"))
    render(out,"01-vorher.png")
    bpy.ops.wm.open_mainfile(filepath=str(out/"Y-Ader.blend"))
    render(out,"02-nachher.png")
    cam = bpy.context.scene.camera
    cam.location = (-1.05,-3.4,0.48)
    target = Vector((-0.07,-0.91,0.12))
    cam.rotation_euler = (target-cam.location).to_track_quat("-Z","Y").to_euler()
    cam.data.ortho_scale = 1.05
    render(out,"03-gabel-detail.png")



if __name__ == "__main__":
    if bpy.app.background and "--" in sys.argv:
        args = sys.argv[sys.argv.index("--")+1:]
        out = Path(args[0]).resolve()
        if "--render-only" in args:
            previews(out)
        else:
            proof(out, "--render" in args)
    else:
        rebuild()
