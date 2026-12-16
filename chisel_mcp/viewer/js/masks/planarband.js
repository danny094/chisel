// SPDX-License-Identifier: AGPL-3.0-or-later
import { chains, cross, delta, dot, incidence, plane } from './polygeometry.js';
import { blenderPolyfill } from './triangulate.js';

// Project._check_net uses Python round(x, 5). Only odd multiples of 1/64
// can be represented exactly halfway between two decimal grid points.
function storedCoordinate(x) {
  if (Number.isInteger(x*64) && Math.abs((x*64)%2)===1) {
    return 2*Math.round(x*50000)/100000;
  }
  return Number(x.toFixed(5));
}

// Share the exact grid conversion between the two planners.
export function storedPoints(point) {
  const cache=new Map();
  return i=>{
    if (!cache.has(i)) {
      const p=point(i);
      cache.set(i,{x:storedCoordinate(p.x),y:storedCoordinate(p.y),z:storedCoordinate(p.z)});
    }
    return cache.get(i);
  };
}

export function positiveTriangles(faces,at,normal) {
  return faces.every(face=>{
    const [a,b,c]=face.map(at);
    return dot(normal,cross(delta(b,a),delta(c,a)))>1e-10;
  });
}

function boundary(tris) {
  const edges=[...incidence(tris).values()].filter(uses=>uses.length===1).map(uses=>uses[0]);
  const loops=chains(edges);
  if (loops.length!==1 || loops[0][0]!==loops[0].at(-1)) return null;
  const face=loops[0].slice(0,-1);
  return face.length===tris.length+2 && face.length<=64 ? face : null;
}

function validSurface(face,point,normal,tolerance) {
  const pts=face.map(point);
  if (!plane(pts,tolerance)) return false;
  const triangles=blenderPolyfill(pts.map(p=>[p.x,-p.z,p.y]));
  return positiveTriangles(triangles,i=>pts[i],normal);
}

// The validated triangle strip winds once around the opening. Its two half
// strips are disks with simple boundaries. Retain both connecting edges.
export function compactPlanarBand(tris,point,stored,normal,half=Math.floor(tris.length/2)) {
  if (Math.max(half,tris.length-half)+2>64) return tris;
  const halves=[boundary(tris.slice(0,half)),boundary(tris.slice(half))];
  if (halves.every(face=>face && validSurface(face,point,normal,0) &&
      validSurface(face,stored,normal,Math.sqrt(3)*1e-5))) return halves;
  return tris;
}
