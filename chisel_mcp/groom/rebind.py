# SPDX-License-Identifier: AGPL-3.0-or-later
"""Only move anchors to a matching, unambiguous skin. Never snap to another sheet."""
import numpy as np
from . import native,shape
from .math3 import Conflict,dist
from .session import allowed
from .roots import Skin


def signature(obj):
    if not native.find(obj):
        return ''
    allowed(obj)
    old,_=native.load(obj)
    return old['groom_stamp']


def prepare(obj,old_part,me,new_part):
    old,state=native.load(obj)
    if not old:
        return None
    before=Skin(obj.data,old_part)
    after=Skin(me,new_part)
    def project(a,mid):
        p=before.point(a)
        tri=before.v[before.f[a[0]]]
        gap=max(.05,min(2.,float(np.max(dist(tri-p)))*.25))
        before.unique(a,2*gap)
        r=after.locate(p,before.normal(a),gap)
        after.unique(r,2*gap)
        if not after.allowed(r,mid,False):
            raise Conflict("Wurzel außerhalb der Maske / Root leaves target mask")
        q=after.point(r)
        back=before.locate(q,after.normal(r),gap+.0001)
        if dist(before.point(back)-p) > max(.002,.28*dist(q-p)):
            raise Conflict("Mehrdeutige Wurzel / Ambiguous root")
        return r
    for t in state['tufts']:
        try:
            a=t['anchor']
            r=t['anchor']=project(a,t['mask'])
            step=after.point(r)-before.point(a)
            t['roots']=[project(x,t['mask']) for x in t['roots']]
            if any(not after.same_island(r,a) for a in t['roots']):
                raise Conflict("Getrennte Hautinseln / Disconnected surfaces")
            for k in ('guide','base'):
                t[k]=(np.array(t[k])+step).tolist()
            shape.validate(t,after)
        except Conflict as e:
            raise Conflict(f"Groom · Büschel / Tuft {t['id']}: {e}") from e
    return state
