// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { toThree } from '../scene.js';
import { mirrorPlaneFor } from './editmirror.js';

// The selected cage remains the pick target. Display the exact post-storage mesh,
// including the trimmed source side and both layers when they overlap.
export function renderMirror(group,base,result,triangulate) {
  const v=result.verts.map(toThree), half=result.faces.length/2;
  const segments=new Map(), sides=[[],[]];
  result.faces.forEach((face,i)=>{
    const side=Number(i>=half);
    for (const tri of triangulate({v},face)) for (const j of tri) sides[side].push(v[j]);
    face.forEach((a,k)=>{
      const b=face[(k+1)%face.length];
      segments.set(a<b?a+','+b:b+','+a,[v[a],v[b]]);
    });
  });
  const geo=points=>new THREE.BufferGeometry().setFromPoints(points);
  const layer=new THREE.Group();
  layer.name='Edit mirror preview';
  sides.forEach((points,i)=>{
    const surface=new THREE.Mesh(geo(points),new THREE.MeshBasicMaterial({
      color:i?0x56758d:0x799dbb,transparent:true,opacity:i?.58:.85,
      side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1
    }));
    surface.renderOrder=6+i;
    layer.add(surface);
  });
  function lines(points,material,order) {
    const obj=new THREE.LineSegments(geo(points),material);
    obj.renderOrder=order;
    if (material.isLineDashedMaterial) obj.computeLineDistances();
    layer.add(obj);
  }
  lines([...segments.values()].flat(),new THREE.LineBasicMaterial({color:0xa9baca,transparent:true,opacity:.7}),8);
  const {x,y,z,d}=mirrorPlaneFor(base), normal=new THREE.Vector3(x,y,z);
  const box=new THREE.Box3().setFromPoints(v);
  const center=box.getCenter(new THREE.Vector3());
  center.addScaledVector(normal,d-center.dot(normal));
  // Longest in-plane extent, including rotated external frames.
  const dir=new THREE.Vector3(), q=new THREE.Vector3();
  for (const p of v) {
    q.subVectors(p,center).projectOnPlane(normal);
    if (q.lengthSq()>dir.lengthSq()) dir.copy(q);
  }
  const size=dir.length();
  if (size>0) {
    dir.multiplyScalar(1.28);
    lines([center.clone().sub(dir),center.clone().add(dir)],new THREE.LineDashedMaterial({
      color:0xc6cbd2,dashSize:size/27,gapSize:size/27,transparent:true,opacity:.8,depthWrite:false}),9);
  }
  if (result.seams.length) {
    const seam=result.seams.flatMap(([a,b])=>[v[a],v[b]]);
    lines(seam,new THREE.LineBasicMaterial({color:0xe5f7ff,transparent:true}),10);
    const dots=new THREE.Points(geo(seam),new THREE.PointsMaterial({
      color:0xecfaff,size:6,sizeAttenuation:false,transparent:true}));
    dots.renderOrder=11;
    layer.add(dots);
  }
  for (const child of group.children) child.visible=false;
  group.userData.mirrorResult=result;
  group.add(layer);
}
