# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run only in factory-startup Blender, with an empty disposable Chisel project."""
def check(app, package):
    import base64
    import importlib
    import bpy
    import numpy as np

    def module(name):
        return importlib.import_module(package + '.' + name)

    masks = module('sculpt_masks')
    sculpt = module('sculpting')
    guard = module('sculpt_guard')
    parts = module('sculpt_parts')
    remesh = module('sculpt_remesh')
    tools = module('tools')
    error = module('ops.base').ToolError
    p = app.project
    assert bpy.app.background and not bpy.context.scene.objects and not p.versions()
    for name, x in [('Head',0), ('Native',3), ('Free',6), ('Clean',9)]:
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=1, location=(x,0,0))
        obj = bpy.context.object
        obj.name = name
        me = obj.data
        while me.uv_layers:
            me.uv_layers.remove(me.uv_layers[0])
        if name != 'Clean':
            layer = me.attributes.new('.sculpt_mask','FLOAT','POINT')
            if name=='Native':
                layer.data[1].value=.125
            if name=='Head':
                layer.data[2].value=.375
                layer.data[3].value=.875
                layer.data[4].value=1
    module('ops.versions').checkpoint(p,'Fixture',claim=True,thumbnail=False)
    p.set_user_lock(True)
    obj = bpy.data.objects['Head']
    n = len(obj.data.vertices)
    def b64(a):
        return base64.b64encode(a).decode('ascii')
    def edit(action, **kw):
        d = sculpt.mesh('Head',p)
        return masks.update(app,p,dict(object="Head", action=action,
            generation=d['savedMasks']['generation'], revision=d['revision'], **kw))
    def delta(i):
        d = sculpt.mesh('Head',p)
        co = np.array(obj.data.vertices[i].co, np.float32)
        co[1]+=.02
        return dict(count=n, revision=d["revision"], protectionKey=d['savedMasks']['protectionKey'],
                    idx=b64(np.array([i],np.uint32)), co=b64(co))
    def state():
        files = [(str(f.relative_to(p.root)), f.stat().st_size, f.stat().st_mtime_ns)
                 for f in p.root.rglob('*') if f.is_file()]
        return (guard.history(p), sorted(files),len(bpy.data.meshes),
                [(o.name, o.data.session_uid, masks._signature(o),len(o.modifiers),
                  list(o.scale)) for o in bpy.context.scene.objects])
    def reject(fragment, fn, *args):
        before=state()
        try:
            fn(*args)
        except error as e:
            assert fragment in str(e), str(e)
        else:
            raise AssertionError(fn)
        assert before==state(), fn
        print('PASS unchanged',fn.__name__,fragment,flush=True)
    for label, weights in [('A',[100,0,25,35]),('B',[0,100,60,70])]:
        data=edit('save', name=label, weights=b64(bytes(weights)+bytes(n-4)))
    assert list(base64.b64decode(data['protection'])[:4])==[100,100,60,70]
    right=data['parts']['Head']['active']
    assert np.allclose(masks.region_protection(p,obj)[:6],[1,1,.6,.875,1,0])
    locked=delta(0)
    reject('Protected',guard.checked_write,app,p,'Head',locked['revision'],sculpt.apply,'Head',locked)
    reject('Protected',parts.ball,p,[0,0,1],.1,'Head',locked)
    reject('Blender mask',sculpt.apply,p,'Head',delta(4))
    old=delta(6)
    edit("enabled",id=right)
    reject('changed',sculpt.apply,p,'Head',old)
    reject('Saved Sculpt',remesh.remesh,p,'Head',delta(6),32,False)
    reject('Blender mask',remesh.remesh,p,'Native',None,32,False)
    reject('Saved Sculpt',parts.merge,p,['Head','Free'])
    reject('Blender mask',parts.merge,p,['Native','Free'])
    prior=delta(1)
    receipt=edit("enabled",id=right,pending=prior)['prior']
    prior["prior"]=receipt
    prior["protectionKey"]=delta(1)['protectionKey']
    sculpt.checked_positions(p,obj,prior)
    reject('Protected',sculpt.apply,p,'Head',dict(prior,co=b64(np.ones(3,np.float32))))
    rewind = dict(prior,co=b64(np.ones(3,np.float32)))
    edit("enabled",id=right,pending=rewind)
    missing = delta(2)
    del missing["protectionKey"]
    reject('changed',sculpt.apply,p,'Head',missing)
    reject('Protected',sculpt.apply,p,'Head',delta(0))
    p.set_user_lock(False)
    def blocked(name, **kwargs):
        before=state()
        res=tools.call(app,name,kwargs)
        print(name,res['content'][0]['text'][:135],flush=True)
        assert res['isError'] and 'mask' in res['content'][0]['text'].lower() and before==state()
    for name in ['Head','Native']:
        for op in [dict(op='remesh_voxel',voxel_size=.1),dict(op='modifier',type='remesh')]:
            blocked('mesh_modify',object=name,operations=[dict(op='shade_smooth'),op])
    blocked('sculpt_region',object='Head',operation='move',offset=[0,.1,0],
            center=list(obj.data.vertices[0].co),radius=.01)
    edit_pos=lambda: np.array([list(v.co) for v in obj.data.vertices])
    before=edit_pos()
    res=tools.call(app,'sculpt_region',dict(object='Head',operation='move',center=[0,0,0],
        radius=2,offset=[0,.1,0],falloff='constant'))
    assert not res['isError'],res
    change=(edit_pos()-before)[:6,1]
    print('MCP region mixed',change,flush=True)
    assert np.allclose(change,[0,.1,.0625,.0125,0,.1],atol=1e-7)
    res=tools.call(app,'mesh_modify',dict(object='Clean',operations=[dict(op='remesh_voxel',voxel_size=.1)]))
    assert not res['isError'],res
    print('MCP clean remesh',res['structuredContent'],flush=True)
    p.set_user_lock(True)
    d=sculpt.mesh('Free',p)
    result=guard.checked_write(app,p,'Free',d['revision'],remesh.remesh,'Free',None,32,False)
    assert result['points']!=n
    print('PASS Blender empty native mask remesh',n,result['points'],guard.history(p),flush=True)
