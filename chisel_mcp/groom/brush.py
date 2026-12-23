# SPDX-License-Identifier: AGPL-3.0-or-later
"""Screen-space comb capsule and depth-aware surface tests, using actual view matrices."""
import heapq
import numpy as np
from .math3 import N, Conflict, unit, dist, solve, frames, lengths, local_dirs
from .shape import fibers, validate


class Brush:
    def __init__(self,b,skin):
        self.body=b
        self.skin=skin
        self.v=np.asarray(b['view'],float).reshape(4,4)
        self.viewport=np.array(b['size'],float)
        self.eye=np.array(b['eye'],float)
        self.dir=np.array(b['dir'],float) if b.get('dir') else None
        self.path=np.asarray(b['path'],float)
        self.radius=float(b['radius'])
        self.delta=np.asarray(b['delta'],float)
        self.focus=np.asarray(b['focus'],float)
        self.depth=float(b['depth'])
        self.strength=float(b['strength'])/100
        self.fall=b['fall']
        self.keep=bool(b['keep'])
        self.trees=[skin.bvh] if b['collision'] else []
        if (len(self.path)>128 or not 1<=self.radius<=400 or not 0<=self.strength<=1
                or not 0<self.depth<2000 or not 0<dist(self.delta)<2000):
            raise Conflict("Ungültiger Strich / Invalid stroke")

    def visible(self,p):
        u=unit(self.eye-p) if self.dir is None else self.dir
        return self.skin.bvh.ray_cast(p+.002*u,u,float(dist(self.eye-p)))[0] is None

    def falloff(self,d):
        t=np.clip(1-d,0,1)
        return t*t*(3-2*t) if self.fall=='soft' else t

    def weights(self,q):
        controls=q
        c=q@self.v[:,:3].T+self.v[:,3]
        if c[:,3].min()<=0:
            return np.zeros(len(q))
        s=(c[:,:2]/c[:,3:]*[1,-1]+1)*self.viewport/2
        # Extra samples on long projected segments. Short segments already resolve the capsule.
        steps=min(128,int(np.ceil(dist(np.diff(s,axis=0)).max() / (.45*self.radius))))
        if steps>1:
            q=np.vstack([(q[:-1,None,:]+np.diff(q,axis=0)[:,None,:]*np.arange(steps)[None,:,None]/steps).reshape(-1,3),q[-1]])
            c=q@self.v[:,:3].T+self.v[:,3]
            s=(c[:,:2]/c[:,3:]*[1,-1]+1)*self.viewport/2
        a=self.path[:-1]
        vec=np.diff(self.path,axis=0)
        uv=np.clip(np.sum((s[:,None]-a)*vec,axis=2)/(np.sum(vec*vec,axis=1)+1e-12),0,1)
        d=dist(s[:,None]-(a+uv[:,:,None]*vec)).min(axis=1)
        dep=abs((q-self.focus)@(unit(self.eye-self.focus) if self.dir is None else self.dir))
        w=self.strength*self.falloff(d/self.radius)*self.falloff(dep/self.depth)
        w[0]=0
        for j in np.flatnonzero(w):
            if not self.visible(q[j]):
                w[j]=0
        if steps>1:
            per_point=np.zeros(len(controls))
            np.maximum.at(per_point,np.ceil(np.arange(len(w))/steps).astype(int),w)
            return per_point
        return w

    def eligible(self,t,mid):
        return not t['hidden'] and not t['locked'] and t['mask']==mid

    def comb(self,t):
        skin=self.skin
        frame=frames(np.array(t['guide']),t['reference'])
        count=0
        for i,(q,r) in enumerate(zip(fibers(t,skin),t['roots'])):
            if not skin.allowed(r,t['mask']):
                continue
            w=self.weights(q)
            if w.max()<=1e-7:
                continue
            curve,_=solve(q,q+self.delta*w[:,None],self.trees,self.keep,skin.normal(r))
            if dist(q-curve).max()<1e-7:
                continue
            t['dirs'][i]=local_dirs(curve,frame).tolist()
            if not self.keep:
                t['lengths'][i]=lengths(curve).tolist()
            count+=1
        return count

    def guide(self,t,gain,index,reset=False):
        if not gain:
            return 0
        skin=self.skin
        if not all(skin.allowed(a,t['mask']) for a in [t['anchor'],*t['roots']]):
            return 0
        q=np.array(t['guide'])
        if not 1<=index<N or not self.visible(q[index]):
            return 0
        if reset:
            out=np.array(t['base'])
        else:
            w=np.minimum(np.arange(N)/index,1.)**1.5
            out,_=solve(q,q+self.delta*w[:,None]*gain,self.trees,self.keep,skin.normal(t['anchor']))
        if dist(q-out).max()<1e-7:
            return 0
        if not self.keep:
            t['lengths']=(np.array(t['lengths'])*(lengths(out)/lengths(q))).tolist()
        t['guide']=out.tolist()
        return len(t['ids'])


def neighborhood(skin,source,limit,mask):
    # Walk eligible edges, never select a nearby sheet by Euclidean proximity.
    g={}
    vs=skin.v
    bits=skin.masks[mask][0]
    for a,b,c in skin.f.tolist():
        if min(bits[a],bits[b],bits[c])<50:
            continue
        for i,j in ((a,b),(b,c),(c,a)):
            g.setdefault(i,set()).add(j)
            g.setdefault(j,set()).add(i)
    q=[(float(dist(vs[i]-skin.point(source))),int(i)) for i in skin.f[source[0]]]
    heapq.heapify(q)
    costs={}
    while q:
        d,i=heapq.heappop(q)
        if d>limit: break
        if i in costs: continue
        costs[i]=d
        for j in g.get(i,()):
            if j not in costs:
                heapq.heappush(q,(d+float(dist(vs[j]-vs[i])),j))
    def distance(target):
        if target[0]==source[0]:
            return float(dist(skin.point(source)-skin.point(target)))
        return min(costs.get(i,np.inf)+dist(vs[i]-skin.point(target)) for i in skin.f[target[0]])
    return distance


def paint(ts,mid,b,skin):
    brush=Brush(b,skin)
    mode=b['mode']
    active=next((t for t in ts if t['id']==b.get('active')),None)
    if mode!='comb' and (not active or not brush.eligible(active,mid)):
        raise Conflict("Leitkurve wählen / Select an unlocked guide")
    if mode=='soft':
        reach=float(b['reach'])
        if not 0<reach<=500:
            raise Conflict("Reichweite / Range")
        distance=neighborhood(skin,active['anchor'],reach,mid)
    changes={}
    if mode=='comb' and (not active or not brush.eligible(active,mid)):
        raise Conflict('Sichtbare Fasern wählen / Pick visible fibers')
    for t in ts:
        if not brush.eligible(t,mid):
            continue
        if mode=='comb':
            if not skin.same_island(active['anchor'],t['anchor']):
                continue
            count=brush.comb(t)
        else:
            gain=1 if t is active else brush.strength*brush.falloff(distance(t['anchor'])/reach) if mode=='soft' else 0
            count=brush.guide(t,gain,int(b['index']),mode=='reset')
            if t is active and not count:
                raise Conflict("Leitkurve geschützt oder unverändert / Guide protected or unchanged")
        if count:
            if brush.trees:
                validate(t,skin)
            changes[str(t['id'])]=count
    if not changes:
        raise Conflict("Keine sichtbaren Fasern getroffen / No visible fibers hit")
    return changes
