// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { projectHit, xyz } from './strand-geometry.js';

export const FLAT_FACTOR = 0.4;

export function reflectedCurves(mesh, graph, curves, scale) {
  const x = graph.mirror.x;
  const normal = xyz(graph.normal);
  normal.x *= -1;
  let side;
  const reflected = [];
  for (const [i,curve] of curves.entries()) {
    if (!curve.length) return null;
    const [a,b] = graph.edges[i];
    const points = [];
    for (const [j,center] of curve.entries()) {
      const r = THREE.MathUtils.lerp(graph.nodes[a][3],graph.nodes[b][3],j/(curve.length-1));
      side ??= Math.sign(center.x-x);
      if ((center.x-x)*side <= r) return null;
      const expected = center.clone();
      expected.x = 2*x-center.x;
      const hit = projectHit(mesh,expected,normal,scale);
      if (!hit || hit.point.distanceTo(expected)>scale*0.006 || Math.abs(hit.point.x-x)<=r) return null;
      hit.point.surfaceNormal = hit.face.normal;
      points.push(hit.point);
    }
    reflected.push(points);
  }
  return {curves:reflected,normal};
}

export function framePlane(a,b,scale) {
  if (Math.abs(a.x-b.x) < scale*0.02 || Math.hypot(a.y-b.y,a.z-b.z)>scale*0.025) return null;
  return {mode:'points',x:(a.x+b.x)/2,a:a.toArray(),b:b.toArray()};
}
