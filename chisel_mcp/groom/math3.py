# SPDX-License-Identifier: AGPL-3.0-or-later
import hashlib
import numpy as np
from mathutils.bvhtree import BVHTree
from ..ops.base import ToolError as Conflict

N=9
X=np.array([1.,0.,0.])



def unit(x):
    n=np.linalg.norm(x,axis=-1,keepdims=True)
    if np.any(n<1e-10):raise Conflict("Richtung nicht eindeutig")
    return x/n


def lengths(q):return np.linalg.norm(np.diff(q,axis=-2),axis=-1)


def dist(x):return np.linalg.norm(x,axis=-1)


def digest(*items):
    h=hashlib.sha256()
    for i in items:h.update(i.tobytes() if isinstance(i,np.ndarray) else str(i).encode())
    return h.hexdigest()


def frames(path,reference):
    # Rotation-minimizing frame via shortest rotation between adjacent tangents.
    t=np.vstack([reference,unit(np.diff(path,axis=0))]); r=[]
    axis=X if abs(t[0,0])<.995 else np.array([0.,1.,0.])
    u=unit(axis-t[0]*np.dot(axis,t[0]))
    for i,z in enumerate(t):
        if i:
            a=t[i-1];v=np.cross(a,z);c=np.dot(a,z)
            if c<-.99999:raise Conflict("Leitkurve knickt um")
            u=unit(u+np.cross(v,u)+np.cross(v,np.cross(v,u))/(1+c))
        r.append(np.stack([u,np.cross(z,u),z],axis=1))
    return np.array(r[1:])


def local_dirs(q,frame):
    return np.einsum("sji,sj->si",frame,unit(np.diff(q,axis=0)))


def from_local(root,frame,directions,sizes):
    v=np.einsum("sij,sj->si",frame,directions)*sizes[:,None]
    return np.vstack([root,root+v.cumsum(0)])


def tree(v,t):return BVHTree.FromPolygons(v.tolist(),t.tolist(),all_triangles=True)


def bary(v,p):
    a,b,c=v;u,w=np.linalg.lstsq(np.stack([b-a,c-a],axis=1),p-a,rcond=None)[0]
    return np.array([1-u-w,u,w])


def crosses(a,b,trees):
    d=b-a; L=float(dist(d));u=unit(d)
    return any(t.ray_cast(a+.002*u,u,max(0,L-.002))[0] is not None for t in trees)


def check_curve(q,trees):
    if any(crosses(a,b,trees) for a,b in zip(q,q[1:])):raise Conflict("Hautdurchdringung")


def solve(base,proposal,obstacles,keep=True,normal=None):
    # One pinned root. Reject if even the corrected segment hits a second wall.
    r=[base[0]]; corrected=0
    for j,(size,want) in enumerate(zip(lengths(base),proposal[1:])):
        u=unit(want-r[-1])
        step=size if keep else float(dist(want-r[-1]))
        inward=bool(obstacles) and normal is not None and not j and u@normal<.001
        q=r[-1]+u*step
        if inward or crosses(r[-1],q,obstacles):
            normal_here=normal if inward else np.array(obstacles[0].find_nearest(r[-1])[1])
            tangent=u-normal_here*(u@normal_here)
            if float(dist(tangent))<1e-8:tangent=X-normal_here*(X@normal_here)
            q=r[-1]+unit(unit(tangent)+.05*normal_here)*step
            corrected+=1
            if crosses(r[-1],q,obstacles):raise Conflict("Länge und Hautabstand unvereinbar. Änderung verworfen.")
        r.append(q)
    return np.array(r),corrected
