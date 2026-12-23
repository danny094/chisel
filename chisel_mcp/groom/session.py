# SPDX-License-Identifier: AGPL-3.0-or-later
"""Revision-bound previews. Only the apply command touches Blender data."""
import copy
import json
from uuid import uuid4
import numpy as np
from .. import sculpting, sculpt_guard as guard, sculpt_masks as masks
from ..ops.owner import require_scene
from ..ops.versions import checkpoint
from . import native,shape
from .math3 import Conflict, digest
from .brush import paint
from .roots import Skin


def allowed(obj):
    if (obj.mode!='OBJECT' or not obj.visible_get() or obj.library or obj.data.library or obj.data.users!=1
            or obj.parent or obj.constraints or obj.find_armature() or obj.data.shape_keys
            or any(m.show_viewport or m.show_render for m in obj.modifiers)
            or not np.allclose(np.array(obj.matrix_world.to_scale()),1,atol=1e-6)
            or obj.matrix_world.to_3x3().determinant()<0):
        raise Conflict("Groom braucht die unveränderte Basisfläche ohne Modifier / Groom requires an unmodified, unscaled skin")


def source(project,b):
    if not project.user_lock or getattr(project,'_sculpt_uncertain',False):
        raise Conflict(guard.STALE)
    require_scene(project)
    obj=sculpting.target(b['object'],project)
    allowed(obj)
    store=masks._read(project)
    part=masks._part(store,obj)
    if not part or not part['masks']:
        raise Conflict("Zuerst Maske speichern / Save a mask first")
    rev=guard.revision(project,obj,*sculpting.mesh_surface_arrays(obj.data))
    if rev!=b['revision'] or b['generation']!=store['generation']:
        raise Conflict(guard.STALE)
    old,state=native.load(obj)
    signature=digest(rev,store['generation'],guard.history(project),tuple(map(tuple,obj.matrix_world)),
                     old.get('groom_stamp') if old else '',sculpting._native_mask(obj.data),
                     [(m.type,m.show_viewport,m.show_render) for m in obj.modifiers])
    return obj,state,signature,part


def preview(state,skin,ratio):
    rows=[]
    for t in state['tufts']:
        values=shape.fibers(t,skin)
        count=max(1,round(len(values)*ratio))
        # Same deterministic subset and order even when shape or camera changes.
        step=np.argsort([(i*2654435761)%2**32 for i in t['ids']])[:count]
        rows.append(dict(id=t['id'],mask=t['mask'],guide=t['guide'],config=t['config'],hidden=t['hidden'],
                         locked=t['locked'],count=len(values),sample=[t['ids'][i] for i in step],
                         lines=[] if t['hidden'] else values[step].round(6).tolist()))
    return rows


def change(state,b,skin):
    ts=state['tufts']
    op=b['op']
    mid=b['mask']
    if mid not in skin.masks:
        raise Conflict(guard.STALE)
    if op=='reset':
        t=next((v for v in ts if v['id']==b.get('active') and v['mask']==mid),None)
        if not t or t['locked'] or t['hidden'] or not all(skin.allowed(r,mid) for r in [t['anchor'],*t['roots']]):
            raise Conflict("Gesperrt / Locked")
        t['guide']=copy.deepcopy(t['base'])
        shape.validate(t,skin)
        return {str(t['id']):len(t['ids'])}
    if op=='plant':
        ident=state['next']
        t=shape.create(skin,mid,ident,state['serial'],np.array(b['center']),float(b['radius']),shape.settings(b['config']))
        if len(ts)>=64 or sum(len(q['ids']) for q in ts)+len(t['ids'])>10000:
            raise Conflict("Vorschaugrenze / Preview limit: 64 tufts, 10000 fibers")
        state.setdefault('groomId',uuid4().hex)
        state['next']+=1
        state['serial']+=len(t['ids'])
        ts.append(t)
        return {str(ident):len(t['ids'])}
    if op=='paint':
        return paint(ts,mid,b,skin)
    targets=[t for t in ts if t['mask']==mid and b.get('active') in (0,t['id'])]
    if not targets or op not in ('hidden','locked','remove','profile'):
        raise Conflict(guard.STALE)
    for t in targets:
        if op in ('hidden','locked'):
            t[op]=bool(b['value'])
        elif t['locked']:
            raise Conflict("Gesperrt / Locked")
        elif op=='remove':
            ts.remove(t)
        else:
            cfg=shape.settings(b['config'])
            shape.reprofile(t,skin,cfg)
    return {}


def command(app,project,b):
    with project._lock:
        if project is not app.project: raise Conflict(guard.STALE)
        op=b['op']
        cache=getattr(project,'_groom',None)
        if op=='cancel':
            if cache and cache['token']==b.get('token'): project._groom=None
            return {'cancelled':True}
        obj,state,stamp,part=source(project,b)
        ratio=float(b.get('ratio',.2))
        if not .01<=ratio<=1: raise Conflict(guard.STALE)
        if op in ('open','read'):
            skin=Skin(obj.data,part)
            if op=='read':
                return dict(tufts=preview(state,skin,ratio))
            cache=dict(stamp=stamp,token=uuid4().hex,skin=skin,past=[],future=[],state=state)
        elif not cache or cache['token']!=b.get('token') or stamp!=cache['stamp']:
            raise Conflict(guard.STALE)
        skin=cache['skin']
        if op=='apply':
            if (not state['tufts'] and not cache['state']['tufts']) or state==cache['state']:
                raise Conflict("Unverändert / Unchanged")
            before=guard.history(project)
            swap=native.Swap(obj,cache['state'],skin)
            try:
                meta=checkpoint(project,'Groom '+obj.name,author='user',tool='viewer_sculpt',thumbnail=False)
            except Exception as e:
                if guard.publication_uncertain(project,before):
                    raise Conflict(guard.UNCERTAIN) from e
                swap.rollback()
                raise
            swap.finish()
            project._groom=None
            return dict(version=meta['id'])
        counts={}
        if op in ('undo','redo'):
            stack,other=('past','future') if op=='undo' else ('future','past')
            if not cache[stack]: raise Conflict(guard.STALE)
            cache[other].append(cache['state'])
            cache['state']=cache[stack].pop()
        elif op not in ('open','view'):
            next_state=copy.deepcopy(cache['state'])
            counts=change(next_state,b,skin)
            if next_state!=cache['state']:
                cache['past']=(cache['past']+[cache['state']])[-16:]
                cache['future']=[]
                cache['state']=next_state
        project._groom=cache
        return dict(tufts=preview(cache['state'],skin,ratio),token=cache['token'],counts=counts,
                    targets={m['id']:m['weights'] for m in part['masks']} if op=='open' else None,
                    dirty=bool(state['tufts'] or cache['state']['tufts']) and state!=cache['state'],undo=bool(cache['past']),redo=bool(cache['future']))
