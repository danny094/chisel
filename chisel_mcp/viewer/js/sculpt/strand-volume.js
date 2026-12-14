// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { FLAT_FACTOR } from './strand-features.js';

const SIDES = 10;

// Local coordinates and linear radius interpolation match the saved strand's samples.
export function tubeGeometry(centers, normal, radiusA, radiusB, epsilon, flat = false) {
  if (centers.every(p=>p.distanceTo(centers[0]) <= epsilon)) return null;
  const last = centers.length-1;
  const positions = [], indices = [];
  for (let i=0;i<=last;i++) {
    const center = centers[i];
    const tangent = centers[Math.min(last,i+1)].clone().sub(centers[Math.max(0,i-1)]);
    if (tangent.lengthSq() <= epsilon*epsilon) {
      tangent.copy(i ? center.clone().sub(centers[i-1]) : centers[1].clone().sub(center));
    }
    if (tangent.lengthSq() <= epsilon*epsilon) return null;
    tangent.normalize();
    const side = (flat && center.surfaceNormal || normal).clone().cross(tangent);
    if (side.lengthSq() < 1e-8) {
      side.set(Math.abs(tangent.x)<0.9 ? 1 : 0,Math.abs(tangent.x)<0.9 ? 0 : 1,0).cross(tangent);
    }
    side.normalize();
    const up = tangent.clone().cross(side);
    const r = THREE.MathUtils.lerp(radiusA,radiusB,i/last);
    for (let j=0;j<SIDES;j++) {
      const angle = 2*Math.PI*j/SIDES;
      positions.push(...center.clone().addScaledVector(side,r*Math.cos(angle)).addScaledVector(up,r*Math.sin(angle)*(flat ? FLAT_FACTOR : 1)).toArray());
      if (i === last) continue;
      const a = i*SIDES+j, b = i*SIDES+(j+1)%SIDES;
      indices.push(a,b,b+SIDES,a,b+SIDES,a+SIDES);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Transient visual tubes and round ends, separate from the mesh sent to Blender. */
export class StrandVolume {
  constructor(scene,color = 0xcf825d) {
    this.group = new THREE.Group();
    this.group.name = 'chisel-strand-preview';
    this.group.matrixAutoUpdate = false;
    this.group.visible = false;
    scene.add(this.group);
    this.material = new THREE.MeshStandardMaterial({color,roughness:0.74});
    this.cap = new THREE.SphereGeometry(1,10,8);
    this.tubes = [];
    this.caps = [];
  }

  update(base, edges, nodes, curves, normal, scale, flat = false) {
    this.group.matrix.copy(base.matrixWorld);
    this.group.matrixWorldNeedsUpdate = true;
    const ends = new Map();
    for (let i=0;i<Math.max(edges.length,this.tubes.length);i++) {
      const curve = curves[i];
      const [a,b] = edges[i] || [];
      const ra = nodes[a]?.[3], rb = nodes[b]?.[3];
      let entry = this.tubes[i];
      if (!curve?.length || entry?.curve !== curve || entry.ra !== ra || entry.rb !== rb || entry.flat !== flat) {
        if (entry?.mesh) {
          this.group.remove(entry.mesh);
          entry.mesh.geometry.dispose();
        }
        entry = null;
        if (curve?.length) {
          const geometry = tubeGeometry(curve,normal,ra,rb,scale*0.0001,flat);
          const mesh = geometry ? new THREE.Mesh(geometry,this.material) : null;
          if (mesh) this.group.add(mesh);
          entry = {curve,ra,rb,mesh,flat};
        }
        this.tubes[i] = entry;
      }
      if (entry?.mesh) {
        ends.set(a,curve[0]);
        ends.set(b,curve.at(-1));
      }
    }
    this.tubes.length = edges.length;
    let drawn = 0;
    for (const [i,point] of ends) {
      if (!this.caps[drawn]) {
        const mesh = new THREE.Mesh(this.cap,this.material);
        this.caps.push(mesh);
        this.group.add(mesh);
      }
      const mesh = this.caps[drawn++];
      mesh.visible = true;
      mesh.position.copy(point);
      const radius = nodes[i][3];
      mesh.scale.set(radius,radius,radius*(flat ? FLAT_FACTOR : 1));
      if (flat) mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),point.surfaceNormal || normal);
      else mesh.quaternion.identity();
    }
    for (let i=drawn;i<this.caps.length;i++) this.caps[i].visible = false;
    this.group.visible = drawn > 0;
    return this.group.visible;
  }

  clear() {
    for (const entry of this.tubes) {
      if (!entry?.mesh) continue;
      this.group.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    }
    for (const mesh of this.caps) this.group.remove(mesh);
    this.tubes.length = this.caps.length = 0;
    this.group.visible = false;
  }
}
