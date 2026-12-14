// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { maskGroup, mk } from '../scene.js';
import { groupColor } from './facegroups.js';
import { faceTriangles } from './draw.js';
import { applyMaskVisibility } from './snap.js';
import { retire } from './retire.js';
import { screw } from './screwpreset.js';

// Detached replacement display. No changes to the base, selection or persisted materials.
function surface(m,base) {
  const positions=[], colors=[], lines=[];
  for (const face of m.faces) {
    const color=new THREE.Color(base ? ((mk.groupColors??true) && groupColor(face)) || base.color : screw.color);
    for (const tri of faceTriangles(m,face)) for (const i of tri) {
      positions.push(m.v[i]);
      colors.push(color.r,color.g,color.b);
    }
    if (base) face.forEach((a,i)=>lines.push(m.v[a],m.v[face[(i+1)%face.length]]));
  }
  const geo=new THREE.BufferGeometry().setFromPoints(positions);
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.computeVertexNormals();
  const material=base ? new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,
    polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:2}) :
    new THREE.MeshStandardMaterial({vertexColors:true,roughness:.55,metalness:.16});
  const mesh=new THREE.Mesh(geo,material);
  if (base) mesh.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(lines),
    new THREE.LineBasicMaterial({color:0x182330,transparent:true,opacity:.75})));
  return mesh;
}

export function presetPreview(base) {
  const group=new THREE.Group();
  maskGroup.add(group);
  function clear() {
    group.traverse(o=>{o.geometry?.dispose();retire(o.material);});
    group.clear();
    mk.presetHidden=null;
    applyMaskVisibility();
  }
  return {
    draw(plan) {
      clear();
      if (!plan) return;
      group.add(surface(plan.result,base),...plan.parts.map(p=>surface(p)));
      mk.presetHidden=base.id;
      applyMaskVisibility();
    },
    close() { clear(); maskGroup.remove(group); },
  };
}
