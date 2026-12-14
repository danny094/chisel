// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';

const presets = await fetch(new URL('./strand-presets.json',import.meta.url)).then(response=>response.json());

const TOO_MANY = 'Zu viele Wiederholteile. Erhöhe den Abstand.';
const TOO_SHORT = 'Der Strang ist für dieses Wiederholprofil zu kurz.';
const MIRROR_ERROR = 'Die Spiegelung passt nicht eindeutig auf dieselbe Oberfläche.';
const MAX_REPEATS = 192;
export const isRepeated = name => Object.hasOwn(presets,name);
export const sampleCount = (length,scale) => Math.min(128,Math.max(16,Math.floor(length/(scale*.0035))+1));

function paths(edges,count) {
  const links = Array.from({length:count},()=>[]);
  edges.forEach(([a,b],i)=>{
    links[a].push([i,b,false]);
    links[b].push([i,a,true]);
  });
  const used = new Set(), result = [];
  for (const adjacent of links) {
    if (adjacent.length===2) continue;
    for (let [edge,end,reverse] of adjacent) {
      if (used.has(edge)) continue;
      const chain = [];
      for (;;) {
        used.add(edge);
        chain.push([edge,reverse]);
        const next = links[end].find(([i])=>!used.has(i));
        if (links[end].length!==2 || !next) break;
        [edge,end,reverse] = next;
      }
      result.push([chain,adjacent.length>2,links[end].length>2]);
    }
  }
  return result;
}

function strip(graph,curves,chain,scale,reference) {
  const track = [], arc = [0];
  let last;
  for (const [i,reverse] of chain) {
    const line = curves[i], basis = reference[i], [a,b] = graph.edges[i];
    if (!line.length) throw new Error(TOO_SHORT);
    for (let j=0;j<line.length;j++) {
      const k = reverse ? line.length-1-j : j;
      const distance = last ? basis[k].distanceTo(last) : 0;
      if (last && distance<=scale*1e-8) continue;
      const radius = THREE.MathUtils.lerp(graph.nodes[a][3],graph.nodes[b][3],k/(line.length-1));
      track.push({point:line[k],radius});
      if (last) arc.push(arc.at(-1)+distance);
      last = basis[k];
    }
  }
  return {track,arc};
}

function frame(track,arc,distance) {
  let lo=0,hi=arc.length-1;
  while (hi-lo>1) {
    const mid = (lo+hi)>>1;
    if (arc[mid]<=distance) lo=mid;
    else hi=mid;
  }
  const t = (distance-arc[lo])/(arc[hi]-arc[lo]);
  const a=track[lo],b=track[hi];
  const n=a.point.surfaceNormal.clone().lerp(b.point.surfaceNormal,t).normalize();
  const side=n.clone().cross(b.point.clone().sub(a.point)).normalize();
  if (side.lengthSq()<1e-12) throw new Error('Die Kurvenrichtung ist für das Wiederholprofil nicht eindeutig.');
  return [a.point.clone().lerp(b.point,t),side,n,THREE.MathUtils.lerp(a.radius,b.radius,t)];
}

function faceTriangles(preset) {
  return preset.faces.flatMap(face=>{
    if (face.length === 3) return [face];
    if (face.length === 4) return [[face[0],face[1],face[2]],[face[0],face[2],face[3]]];
    const x = preset.vertices[face[0]][0];
    const dropX = face.every(i=>preset.vertices[i][0]===x);
    const plane = face.map(i=>new THREE.Vector2(...(dropX ? preset.vertices[i].slice(1) : preset.vertices[i].slice(0,2))));
    const direction = Math.sign(THREE.ShapeUtils.area(plane));
    return THREE.ShapeUtils.triangulateShape(plane,[]).map(tri=>{
      const [a,b,c]=tri;
      const sign=Math.sign(plane[b].clone().sub(plane[a]).cross(plane[c].clone().sub(plane[a])));
      return (sign===direction?tri:[a,c,b]).map(i=>face[i]);
    });
  });
}

export function repeatMesh(graph,curves,scale,mirrored=false,reference=curves) {
  const preset = presets[graph.profile], triangles = faceTriangles(preset);
  const size=graph.repeat?.size ?? 1, spacing=graph.repeat?.spacing ?? 1;
  const radius=Math.max(...graph.nodes.map(p=>p[3]))*size;
  const pitch=preset.pitch*radius*spacing, margin=preset.extent*radius;
  const positions=[],indices=[];
  let count=0;
  for (const [chain,forkStart,forkEnd] of paths(graph.edges,graph.nodes.length)) {
    const {track,arc}=strip(graph,curves,chain,scale,reference);
    const low=margin+(forkStart?radius:0), high=arc.at(-1)-margin-(forkEnd?radius:0);
    if (high<low) continue;
    const n=1+Math.floor((high-low+scale*1e-9)/pitch);
    count+=n;
    if (count>MAX_REPEATS) throw new Error(TOO_MANY);
    const start=(low+high-pitch*(n-1))*0.5;
    for (let i=0;i<n;i++) {
      const at=start+i*pitch, r=frame(track,arc,at)[3]*size;
      const offset=positions.length/3;
      for (const [along,lateral,height] of preset.vertices) {
        const [p,side,normal]=frame(track,arc,at+along*r);
        p.addScaledVector(side,lateral*r*(mirrored?-1:1)).addScaledVector(normal,height*r);
        positions.push(...p.toArray());
      }
      for (const [a,b,c] of triangles) indices.push(offset+a,offset+(mirrored?c:b),offset+(mirrored?b:c));
    }
  }
  if (!count) throw new Error(TOO_SHORT);
  if (graph.mirror) {
    const x=graph.mirror.x;
    const side=Math.sign(reference[0][0].x-x)*(mirrored?-1:1);
    for (let i=0;i<positions.length;i+=3) if ((positions[i]-x)*side<=0) throw new Error(MIRROR_ERROR);
  }
  return {positions,indices,count};
}

export class RepeatVolume {
  constructor(scene,color) {
    this.material = new THREE.MeshStandardMaterial({color,roughness:.74});
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(),this.material);
    this.mesh.matrixAutoUpdate=false;
    this.mesh.visible=false;
    scene.add(this.mesh);
  }

  update(base,graph,curves,scale,mirrored=false,reference=curves) {
    const {positions,indices}=repeatMesh(graph,curves,scale,mirrored,reference);
    const next=new THREE.BufferGeometry();
    next.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    next.setIndex(indices);
    next.computeVertexNormals();
    this.mesh.geometry.dispose();
    this.mesh.geometry=next;
    this.mesh.matrix.copy(base.matrixWorld);
    this.mesh.matrixWorldNeedsUpdate=true;
    this.mesh.visible=true;
    return true;
  }

  clear() {
    if (!this.mesh.visible) return;
    this.mesh.geometry.dispose();
    this.mesh.geometry=new THREE.BufferGeometry();
    this.mesh.visible=false;
  }
}
