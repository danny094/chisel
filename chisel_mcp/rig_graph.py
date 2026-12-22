# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""Directed Rig Studio joints in Blender world space. Independent of Sculpt attachments."""
import math
import re


def check(ok, message="invalid"):
    if not ok:
        raise ValueError("rig:" + message)


def vector(value):
    check(isinstance(value, list) and len(value) == 3 and
          all(type(x) in (float, int) and math.isfinite(x) and abs(x) < 1e6 for x in value))
    return value


def validate(raw):
    check(isinstance(raw, list) and len(raw) <= 256)
    nodes = {}
    for n in raw:
        check(isinstance(n, dict))
        key = n.get("id")
        check(isinstance(key, str) and re.fullmatch(r"j[a-z0-9]{1,32}", key) and key not in nodes)
        check(n["kind"] in ("root", "multi", "hinge", "target", "end"))
        check(n["color"] in ("main", "arm", "leg"))
        check(isinstance(n["size"], int) and 12 <= n["size"] <= 80)
        check(n["parent"] is None or isinstance(n["parent"], str))
        check(n["axis"] in ("X","Y","Z") and n["axes"] in ("X","Y","Z","XY","XZ","YZ","XYZ"))
        check(type(n["min"]) in (float, int) and type(n["max"]) in (float, int))
        check(-180 <= n["min"] <= n["max"] <= 180 and type(n.get("reach", 2)) is int and n.get("reach", 2) in (1, 2, 3))
        vector(n["p"])
        for axis, angle in zip("XYZ", vector(n["angles"])):
            check(-180 <= angle <= 180)
            if n["kind"] == "hinge":
                check(n["min"] <= angle <= n["max"] if axis == n["axis"] else angle == 0, "limit")
            else:
                check(not angle or (axis in n["axes"] and n["kind"] in ("multi","root")), "limit")
        nodes[key] = n
    for key, n in nodes.items():
        p = n["parent"]
        if p is not None:
            check(p in nodes and n["kind"] != "root" and nodes[p]["kind"] not in ("target","end"))
            check(math.dist(n["p"],nodes[p]["p"]) > 1e-5, "short")
        else:
            check(n["kind"] != "end")
        seen = {key}
        while p is not None:
            check(p not in seen and p in nodes, "cycle")
            seen.add(p)
            p = nodes[p]["parent"]
    return nodes


def ik_path(nodes, key):
    """Leaf first. Never pull the root or another branch along with a target."""
    check(key in nodes and nodes[key]["kind"] == "target", "target")
    path = []
    for _ in range(nodes[key].get("reach", 2)):
        parent = nodes[key]["parent"]
        if (not parent or nodes[parent]["kind"] == "root" or
                sum(n["parent"] == parent for n in nodes.values()) != 1):
            break
        path.append(key)
        key = parent
    check(path, "target")
    return path
