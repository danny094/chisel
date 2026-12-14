# SPDX-License-Identifier: AGPL-3.0-or-later
"""Arc-length placement for repeating Strand profiles."""

import json
from pathlib import Path

import numpy as np

PRESETS = json.loads((Path(__file__).parent/"viewer/js/sculpt/strand-presets.json").read_text())
TOO_MANY = "Zu viele Wiederholteile. Erhöhe den Abstand."
TOO_SHORT = "Der Strang ist für dieses Wiederholprofil zu kurz."
MAX_REPEATS = 192


def settings(graph):
    values = graph.get("repeat", {})
    if not isinstance(values,dict):
        raise ValueError("Ungültige Wiederholparameter.")
    spacing, size = values.get("spacing",1),values.get("size",1)
    if any(type(v) not in (int,float) or not np.isfinite(v) for v in (spacing,size)):
        raise ValueError("Ungültige Wiederholparameter.")
    if not 1 <= spacing <= 2.5 or not .5 <= size <= 1.6:
        raise ValueError("Ungültige Wiederholparameter.")
    return spacing,size


def paths(edges,node_count):
    links = [[] for _ in range(node_count)]
    for index,(a,b,*_) in enumerate(edges):
        links[a].append((index,b,False))
        links[b].append((index,a,True))
    used = set()
    for adjacent in links:
        if len(adjacent) == 2:
            continue
        for index,end,reverse in adjacent:
            if index in used:
                continue
            chain = []
            while True:
                used.add(index)
                chain.append((index,reverse))
                remaining = [link for link in links[end] if link[0] not in used]
                if len(links[end]) != 2 or not remaining:
                    break
                index,end,reverse = remaining[0]
            yield chain,len(adjacent)>2,len(links[end])>2


def _strip(curves,chain,scale,reference):
    parts,bases = [],[]
    for edge,reverse in chain:
        curve = curves[edge][::-1] if reverse else curves[edge]
        basis = reference[edge][::-1] if reverse else reference[edge]
        bases.append(basis if not parts else basis[1:])
        parts.append(curve if not parts else curve[1:])
    samples = np.concatenate(parts)
    basis = np.concatenate(bases)[:,:3]
    keep = [0]
    for i,point in enumerate(basis[1:],1):
        if np.linalg.norm(point-basis[keep[-1]]) > scale*1e-8:
            keep.append(i)
    samples = samples[keep]
    seg = np.diff(samples[:,:3],axis=0)
    arc = np.concatenate(([0.],np.cumsum(np.linalg.norm(np.diff(basis[keep],axis=0),axis=1))))
    return samples,seg,arc


def _unit(v):
    length = np.linalg.norm(v)
    if length < 1e-9:
        raise ValueError("Die Kurvenrichtung ist für das Wiederholprofil nicht eindeutig.")
    return v/length


def _frame(samples,segments,arc,distance):
    i = min(max(0,int(np.searchsorted(arc,distance,side="right")-1)),len(segments)-1)
    t = (distance-arc[i])/(arc[i+1]-arc[i])
    interp = samples[i]*(1-t)+samples[i+1]*t
    n = _unit(interp[4:])
    side = _unit(np.cross(n,segments[i]))
    return interp[:3],side,n,interp[3]


def geometry(graph,curves,scale,mirror=False,reference=None):
    reference = curves if reference is None else reference
    preset = PRESETS[graph["profile"]]
    spacing,size = settings(graph)
    radius = max(v[3] for v in graph["nodes"])*size
    pitch, margin = preset["pitch"]*radius*spacing,preset["extent"]*radius
    verts,faces = [],[]
    count = 0
    for chain,fork_start,fork_end in paths(graph["edges"],len(graph["nodes"])):
        samples,segments,arc = _strip(curves,chain,scale,reference)
        low = margin+(radius if fork_start else 0)
        high = arc[-1]-margin-(radius if fork_end else 0)
        if high < low:
            continue
        n = 1+int((high-low+scale*1e-9)/pitch)
        count += n
        if count > MAX_REPEATS:
            raise ValueError(TOO_MANY)
        start = (low+high-pitch*(n-1))*0.5
        for i in range(n):
            at = start+i*pitch
            r = _frame(samples,segments,arc,at)[3]*size
            off = len(verts)
            for along,lateral,height in preset["vertices"]:
                center,side,normal,_ = _frame(samples,segments,arc,at+along*r)
                verts.append(center+side*lateral*r*(-1 if mirror else 1)+normal*height*r)
            faces.extend([off+j for j in (reversed(face) if mirror else face)] for face in preset["faces"])
    if not verts:
        raise ValueError(TOO_SHORT)
    return np.array(verts),faces
