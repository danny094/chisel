# SPDX-License-Identifier: AGPL-3.0-or-later
"""Triangle bindings in object-local millimeters. No UV or nearest-shell fallback."""
import base64
import numpy as np
from .. import sculpting
from .math3 import Conflict, unit, tree, bary, dist


class Skin:
    def __init__(self, mesh, part):
        self.mesh=mesh
        co, tri = sculpting.mesh_surface_arrays(mesh)
        self.v = co.reshape(-1,3).astype(float)*1000
        self.f = tri.reshape(-1,3)
        self.bvh = tree(self.v,self.f)
        self.native = sculpting._native_mask(mesh)
        self.masks = {m['id']:(np.frombuffer(base64.b64decode(m['weights']),np.uint8), m['enabled'])
                      for m in part['masks']}

    def same_island(self,a,b):
        if not hasattr(self,'islands'):
            links={}
            for i,j,k in self.f.tolist():
                links.setdefault(i,set()).update((j,k))
                links.setdefault(j,set()).update((i,k))
                links.setdefault(k,set()).update((i,j))
            self.islands={}
            for i in links:
                if i in self.islands: continue
                todo=[i]
                self.islands[i]=i
                while todo:
                    for j in links[todo.pop()]:
                        if j not in self.islands:
                            self.islands[j]=i
                            todo.append(j)
        return self.islands[self.f[a[0],0]]==self.islands[self.f[b[0],0]]

    def point(self, a):
        return np.array(a[1]) @ self.v[self.f[a[0]]]

    def normal(self, a):
        x,y,z = self.v[self.f[a[0]]]
        return unit(np.cross(y-x,z-x))

    def allowed(self, a, mid, protection=True):
        keys = self.f[a[0]]
        if mid not in self.masks or a[1] @ self.masks[mid][0][keys].astype(float) < 50:
            return False
        if not protection:
            return True
        if self.native is not None and np.dot(a[1],self.native[keys])>0:
            return False
        return not any(on and key!=mid and np.dot(a[1],w[keys])>0 for key,(w,on) in self.masks.items())

    def locate(self, q, n=None, limit=.01):
        p,normal,i,r = self.bvh.find_nearest(q,limit)
        if p is None or (n is not None and np.dot(n,normal)<.75):
            raise Conflict("Keine sichere Wurzel / Uncertain root")
        w = bary(self.v[self.f[i]],np.array(p))
        if w.min() < -1e-4:
            raise Conflict("Wurzel außerhalb / Root outside")
        w = w.clip(0,1)
        return [i,(w/w.sum()).tolist()]

    def unique(self, a, gap):
        p = self.point(a)
        n = self.normal(a)
        for q,m,j,d in self.bvh.find_nearest_range(p,gap):
            if j!=a[0] and (np.dot(m,n)<.65 or abs(np.dot(np.array(q)-p,n))>.25*max(d,.001)):
                raise Conflict("Nahe Hautschichten / Ambiguous layers")

    def scatter(self, center, radius, mid, count, rng):
        anchor = self.locate(center)
        n = self.normal(anchor)
        self.unique(anchor,.2)
        if not self.allowed(anchor,mid):
            raise Conflict("Außerhalb oder gesperrt / Outside mask or protected")
        x = unit(np.cross(n,np.eye(3)[np.argmin(abs(n))]))
        y = np.cross(n,x)
        roots = []
        for j in range(count):
            angle = j*2.39996323 + rng.uniform(-.17,.17)
            offset = (np.cos(angle)*x+np.sin(angle)*y)*radius*np.sqrt((j+.5)/count)
            origin = self.point(anchor)+offset
            p,_,_,_ = self.bvh.ray_cast(origin+n*radius,-n,2*radius)
            if p is None or abs(np.dot(np.array(p)-origin,n))>.45*dist(offset):
                continue
            try:
                a = self.locate(p,n)
            except Conflict:
                continue
            self.unique(a,.2)
            if self.same_island(anchor,a) and self.allowed(a,mid):
                roots.append(a)
        if not roots:
            raise Conflict("Kein Platz in der Maske / Mask too small")
        return anchor,roots
