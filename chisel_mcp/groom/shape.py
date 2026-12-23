# SPDX-License-Identifier: AGPL-3.0-or-later
"""One pinned poly guide per tuft. Child tangents live in the guide frame."""
import numpy as np
from .math3 import (N, Conflict, dist, unit, frames, lengths, local_dirs, from_local,
                     solve, check_curve)
from .profile import sample

RANGES = {'density':(1,500),'length':(.5,500),'root':(.01,3),'tip':(.001,3),
          'clump':(0,100),'curl':(0,100),'spread':(0,100),'angle':(-75,75),'seed':(0,1000000)}


def settings(raw):
    result = {}
    for k,(lo,hi) in RANGES.items():
        v=float(raw[k])
        if not lo<=v<=hi:
            raise Conflict("Ungültige Einstellung / Invalid setting: "+k)
        result[k]=v
    result['profile']=list(map(float,raw['profile']))
    sample(result['profile'],np.eye(3))
    return result


def fibers(t,skin):
    frame = frames(np.array(t['guide']),t['reference'])
    return np.array([from_local(skin.point(a),frame,o,np.array(size))
                     for a,o,size in zip(t['roots'],t['dirs'],t['lengths'])])


def remember(t,curves):
    frame = frames(np.array(t['guide']),t['reference'])
    t['dirs']=[local_dirs(q,frame).tolist() for q in curves]
    t['lengths']=lengths(np.array(curves)).tolist()


def validate(t,skin):
    g = np.array(t['guide'])
    if dist(g[0]-skin.point(t['anchor']))>1e-6:
        raise Conflict("Wurzel verändert / Root changed")
    for a,q in zip([t['anchor'],*t['roots']],[g,*fibers(t,skin)]):
        if not np.isfinite(q).all() or lengths(q).min()<1e-5 or (q[1]-q[0])@skin.normal(a)<=0:
            raise Conflict("Konflikt an der Haut / Skin conflict")
        check_curve(q,[skin.bvh])


def create(skin,mid,ident,first,center,radius,cfg):
    count = max(1,round(np.pi*radius**2*cfg['density']/100))
    if not 0<radius<=500 or count>6500:
        raise Conflict("Fläche oder Dichte reduzieren / Reduce radius or density")
    rng=np.random.default_rng([int(cfg['seed']),ident])
    a,roots=skin.scatter(center,radius,mid,count,rng)
    n=skin.normal(a)
    x=unit(np.cross(n,np.eye(3)[np.argmin(abs(n))]))
    y=np.cross(n,x)
    angle=np.radians(cfg['angle'])
    direction=n*np.cos(angle)+x*np.sin(angle)
    axis=np.linspace(0,1,N)[:,None]
    g=skin.point(a)+cfg['length']*axis*direction
    t=dict(id=ident,reference=direction.tolist(),mask=mid,config=cfg,anchor=a,roots=roots,guide=g.tolist(),base=g.tolist(),
           ids=list(range(first,first+len(roots))),locked=False,hidden=False)
    t['spreadAxes']=[x.tolist(),y.tolist()]
    t['noise']=rng.normal(size=(len(roots),2)).tolist()
    remember(t,rest(t,skin))
    validate(t,skin)
    return t


def rest(t,skin):
    # Use stable random coefficients. Never draw a new distribution on a settings edit.
    cfg=t["config"]
    x,y=np.array(t['spreadAxes'])
    g=np.array(t['base'])
    axis=np.linspace(0,1,N)[:,None]
    curves=[]
    for r,(u,v) in zip(t['roots'],t['noise']):
        root=skin.point(r)
        spread=(x*u+y*v)*cfg['length']*.001*cfg['spread']
        curl=cfg['length']*.00045*cfg['curl']*((np.cos(axis*2*np.pi)-1)*x+np.sin(axis*2*np.pi)*y)
        q=(g+root-g[0])+axis*spread+curl+(g[0]-root)*axis*cfg['clump']/100
        direct=unit(np.diff(q,axis=0))*cfg['length']/(N-1)
        curves.append(np.vstack([root,root+direct.cumsum(0)]))
    return np.array(curves)


def reprofile(t,skin,cfg):
    if t['hidden'] or not all(skin.allowed(a,t['mask']) for a in [t['anchor'],*t['roots']]):
        raise Conflict('Gesperrt / Locked')
    previous=t['config']
    if any(previous[k]!=cfg[k] for k in ('density','seed')):
        raise Conflict('Verteilung nur beim Setzen / Distribution is set when planting')
    if any(previous[k]!=cfg[k] for k in ('length','angle','clump','spread','curl')):
        old=frames(np.array(t['base']),t['reference'])
        orig=np.array([local_dirs(q,old) for q in rest(t,skin)])
        factor=cfg['length']/previous['length']
        angle=np.radians(cfg['angle']-previous['angle'])
        axis=np.array(t['spreadAxes'][1])
        for k in ('base','guide'):
            q=np.array(t[k]);v=q-q[0]
            rotated=v*np.cos(angle)+np.cross(axis,v)*np.sin(angle)+np.outer(v@axis,axis)*(1-np.cos(angle))
            t[k]=(q[0]+factor*rotated).tolist()
        t['lengths']=(np.array(t['lengths'])*factor).tolist()
        t['config']=cfg
        frame=frames(np.array(t['base']),t['reference'])
        new=np.array([local_dirs(q,frame) for q in rest(t,skin)])
        # Parallel-transport each existing local deviation from old rest to new rest.
        v=np.cross(orig,new)
        denom=1+(orig*new).sum(axis=-1,keepdims=True)
        if denom.min()<1e-6:
            raise Conflict("Winkel zu groß / Ambiguous rotation")
        dirs=np.array(t['dirs'])
        c=np.cross(v,dirs)
        t['dirs']=unit(dirs+c+np.cross(v,c)/denom).tolist()
    t['config']=cfg
    validate(t,skin)
