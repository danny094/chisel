// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';

export const xyz = (p) => new THREE.Vector3(...p.slice(0, 3));
const mix = (a, b, t) => a.clone().lerp(b, t);

export function cubic(graph, edge, t) {
  const [a,b,h1,h2] = edge;
  const u = 1-t;
  return xyz(graph.nodes[a]).multiplyScalar(u*u*u)
    .addScaledVector(xyz(h1), 3*u*u*t).addScaledVector(xyz(h2), 3*u*t*t)
    .addScaledVector(xyz(graph.nodes[b]), t*t*t);
}

export function splitEdge(graph, index, t) {
  const [a,b,h1,h2] = graph.edges[index];
  const l = mix(xyz(graph.nodes[a]), xyz(h1), t), m = mix(xyz(h1), xyz(h2), t);
  const r = mix(xyz(h2), xyz(graph.nodes[b]), t);
  const l2 = mix(l, m, t), r2 = mix(m, r, t), node = mix(l2, r2, t);
  const j = graph.nodes.length;
  graph.nodes.push([...node.toArray(), THREE.MathUtils.lerp(graph.nodes[a][3], graph.nodes[b][3], t)]);
  graph.edges.splice(index, 1, [a,j,l.toArray(),l2.toArray()], [j,b,r2.toArray(),r.toArray()]);
  return j;
}

export function addEdge(graph, a, p, radius) {
  const b = graph.nodes.length, start = xyz(graph.nodes[a]);
  graph.nodes.push([...p.toArray(), radius]);
  graph.edges.push([a,b,mix(start,p,1/3).toArray(),mix(start,p,2/3).toArray()]);
  return b;
}

// One front-facing sheet within a short, fixed projection window, in source-object space.
export function project(mesh, raw, normal, scale) {
  return projectHit(mesh,raw,normal,scale)?.point ?? null;
}

export function projectHit(mesh, raw, normal, scale) {
  const reach = scale * 0.24, eps = scale * 0.00001;
  const ray = new THREE.Ray(raw.clone().addScaledVector(normal, reach), normal.clone().negate());
  // MeshBVH 0.7.3 does not take a ray distance limit.
  const hits = mesh.geometry.boundsTree?.raycast(ray, THREE.DoubleSide)
    .filter(hit => hit.distance <= 2 * reach);
  if (!hits?.length) return null;
  hits.sort((a,b) => a.distance-b.distance);
  const first = hits[0];
  return first.face.normal.dot(normal) >= 0.3 &&
    !hits.some(hit => hit.distance - first.distance > eps) ? first : null;
}

// A freshly drawn span is linear in the projection plane. Do not rotate the
// projection of a branch or a hand-shaped curve when moving one of its ends.
export function straightSpan(graph, scale) {
  if (graph.edges.length !== 1) return false;
  const [a,b,h1,h2] = graph.edges[0], n = xyz(graph.normal);
  return [h1,h2].every((h,i) => {
    const d = xyz(h).sub(mix(xyz(graph.nodes[a]),xyz(graph.nodes[b]),(i+1)/3));
    return d.addScaledVector(n,-n.dot(d)).lengthSq() < (scale*1e-6)**2;
  });
}

// Aim between the two surface normals. Lift only the depth of the controls
// towards the tangent planes so a long chord needn't pass through the object.
// Both endpoints and every displayed sample still require a unique sheet.
export function fitSpan(mesh, fixed, end, endNormal, scale) {
  const a = fixed.point, b = end, na = fixed.face.normal;
  const n = na.clone().add(endNormal);
  if (n.lengthSq() < 1e-10) return null;
  n.normalize();
  const handles = [];
  for (const [p,other,axis] of [[a,b,na],[b,a,endNormal]]) {
    const dot = axis.dot(n);
    if (dot < 0.3) return null;
    const q = project(mesh,p,n,scale);
    if (!q || q.distanceTo(p) >= scale*0.001) return null;
    const h = mix(p,other,1/3);
    const rise = axis.dot(p.clone().sub(h))/dot;
    const limit = p.distanceTo(other)*0.5;
    handles.push(h.addScaledVector(n,THREE.MathUtils.clamp(rise,-limit,limit)).toArray());
  }
  return {normal:n.toArray(),handles};
}
