# SPDX-License-Identifier: AGPL-3.0-or-later
import bpy
import numpy as np
from .math3 import N,Conflict



def attr(data,k,t,domain,items,prop="value"):
    a=data.attributes.new(k,t,domain)
    a.data.foreach_set(prop,np.ascontiguousarray(items,dtype=np.int32 if t=="INT" else np.float32).ravel())


def columns(obj,k):
    a=obj.data.attributes[k]
    return np.array([i.vector[:] if hasattr(i,"vector") else i.value for i in a.data])


def evaluated(ob):
    bpy.context.view_layer.update()
    e=ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    if len(e.modifiers[0].node_warnings):raise Conflict(str([w.message for w in e.modifiers[0].node_warnings]))
    d=e.data
    co=np.empty(len(d.points)*3,np.float32)
    d.attributes["position"].data.foreach_get("vector",co)
    ids=np.empty(len(d.curves),np.int32);labels=ids.copy()
    for k,arr in (("fiber_id",ids),("tuft_id",labels)):d.attributes[k].data.foreach_get("value",arr)
    if len(set(ids))!=len(ids):raise Conflict("Duplicate fiber ID")
    order=np.argsort(ids)
    return ids[order],labels[order],co.reshape(-1,N,3)[order]


def make_nodes(ob,p):
    g=bpy.data.node_groups.new("Chisel Groom • Curves","GeometryNodeTree")
    for opt in ["INPUT","OUTPUT"]:g.interface.new_socket(name="Geometry",in_out=opt,socket_type="NodeSocketGeometry")
    def node(kind,x,y=0):
        n=g.nodes.new(kind);n.location=(x,y);return n
    def read(k,x,y,t="FLOAT_VECTOR"):
        a=node("GeometryNodeInputNamedAttribute",x,y)
        a.data_type=t;a.inputs["Name"].default_value=k
        return a.outputs["Attribute"]
    L=g.links.new
    gi=node("NodeGroupInput",-800,300);go=node("NodeGroupOutput",2400,300)
    pts=node("GeometryNodeObjectInfo",-800,-160)
    pts.inputs["Object"].default_value=p
    it=node("GeometryNodeInterpolateCurves",-420,300)
    it.inputs["Max Neighbors"].default_value=1
    a=read("tuft_id",-800,100,"INT")
    L(gi.outputs[0],it.inputs[0]);L(pts.outputs["Geometry"],it.inputs["Points"])
    for k in ["Guide Group ID","Point Group ID"]:L(a,it.inputs[k])
    geo=it.outputs[0]
    par=node("GeometryNodeSplineParameter",-400,-140)
    for j in range(1,N):
        x=-120+j*255
        cmp=node("FunctionNodeCompare",x,-75)
        cmp.data_type="INT";cmp.operation="EQUAL"
        inputs=[i for i in cmp.inputs if i.enabled]
        L(par.outputs["Index"],inputs[0]);inputs[1].default_value=j
        pos=node("GeometryNodeSetPosition",x,320)
        L(geo,pos.inputs["Geometry"]);L(cmp.outputs[0],pos.inputs["Selection"])
        L(read("shift_%02d"%j,x,-390),pos.inputs["Offset"])
        geo=pos.outputs[0]
    L(geo,go.inputs[0]);ob.modifiers.new("Chisel Groom","NODES").node_group=g


def install(skin,guides,roots,ids,labels,anchors,offsets,sizes,meta,radii,shape):
    d=bpy.data.hair_curves.new("Guides")
    ob=bpy.data.objects.new("Groom",d);bpy.context.collection.objects.link(ob)
    ob.parent=skin
    d.surface=skin
    for k,v in meta.items():ob[k]=v
    d.add_curves([N]*len(guides));d.set_types(type="POLY")
    attr(d,"tuft_id","INT","CURVE",list(guides))
    attr(d,"radius","FLOAT","POINT",radii)
    d.attributes["position"].data.foreach_set("vector",np.float32(list(guides.values())).ravel()/1000)
    m=bpy.data.meshes.new("Samples")
    p=bpy.data.objects.new("Roots",m);p.hide_render=True
    m.from_pydata((roots/1000).tolist(),[],[])
    attr(m,"tuft_id","INT","POINT",labels)
    attr(m,"fiber_id","INT","POINT",ids)
    attr(m,"tri","INT","POINT",[x[0] for x in anchors])
    attr(m,"bary","FLOAT_VECTOR","POINT",[x[1] for x in anchors],"vector")
    for j in range(1,N):
        attr(m,"dir_%02d"%j,"FLOAT_VECTOR","POINT",offsets[:,j-1],"vector")
        attr(m,"len_%02d"%j,"FLOAT","POINT",sizes[:,j-1])
        attr(m,"shift_%02d"%j,"FLOAT_VECTOR","POINT",np.zeros_like(roots),"vector")
    update_shifts(ob,p,shape)
    make_nodes(ob,p)
    return ob,p


def update_shifts(ob,p,shape):
    # Recompute only the derived GN cache after a guide edit. Stored local offsets are authoritative.
    g={i:q for i,q in zip(columns(ob,"tuft_id"),columns(ob,"position").reshape(-1,N,3)*1000)}
    labels=columns(p,"tuft_id");roots=columns(p,"position")*1000
    diff=shape-roots[:,None,:]-np.array([g[i]-g[i][0] for i in labels])
    for j in range(1,N):
        p.data.attributes["shift_%02d"%j].data.foreach_set("vector",np.float32(diff[:,j]/1000).ravel())
    p.data.update();ob.data.update_tag()
