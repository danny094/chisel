// SPDX-License-Identifier: AGPL-3.0-or-later
import { distance, fitPlane, tolerance } from './rulegeometry.js';

// A warped polygon can have several triangle normals but no reference plane.
export function referenceFace(points) {
  try {
    const plane = fitPlane(points);
    if (points.every(p => Math.abs(distance(plane,p)) <= tolerance)) return {points, normal:plane.n};
  } catch { /* Collinear vertices supply no orientation. */ }
  return null;
}

// A parallel offset is harmless: the picked edge supplies only an orientation.
export function perpendicularReference(hit, normal) {
  if (!hit) return {error:'Auf eine Gitterkante zeigen'};
  const edge = hit.b.clone().sub(hit.a);
  if (edge.lengthSq() <= tolerance**2) return {error:'Referenzkante hat keine messbare Länge'};
  if (hit.ambiguous) return {error:'Mehrere Kanten am Zeiger · eine Kantenmitte wählen'};
  if (Math.abs(edge.normalize().dot(normal)) > 1e-4) return {error:'Referenzkante kippt aus der Ebene'};
  return {a:hit.a,b:hit.b,direction:normal.clone().cross(edge).normalize()};
}

// The input is a displacement from the snap base, never from the reference face.
export function inPlane(delta, normal, edge) {
  const projected = delta.clone().projectOnPlane(normal);
  if (!edge || projected.lengthSq() === 0) return projected;
  const slope = edge.dot(normal);
  if (Math.abs(slope) < 1e-4) return projected;
  return delta.clone().addScaledVector(edge,-delta.dot(normal)/slope);
}
