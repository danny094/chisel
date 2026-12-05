// SPDX-License-Identifier: AGPL-3.0-or-later
import { Vector3 } from 'three';

export const tolerance = 1e-6; // one micrometre in model coordinates
const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
const mean = points => points.reduce((c, p) => c.add(p), new Vector3()).divideScalar(points.length);
export const distance = (plane, p) => p.clone().sub(plane.o).dot(plane.n);
export const projected = (plane, p) => p.clone().addScaledVector(plane.n, -distance(plane, p));

// Jacobi rotations on the symmetric covariance matrix. The least eigenvector is
// the normal minimizing the squared orthogonal distances to the sample points.
function leastNormal(points, origin, basis) {
  const size = basis.length;
  const samples = points.map(p => basis.map(axis => axis.dot(p.clone().sub(origin))));
  const a = basis.map((_, i) => basis.map((_, j) => samples.reduce((s, v) => s + v[i] * v[j], 0)));
  const vectors = basis.map(v => v.clone());
  for (let pass = 0; pass < 24; pass++) {
    let i = 0, j = 1;
    for (let r = 0; r < size; r++) for (let c = r + 1; c < size; c++) {
      if (Math.abs(a[r][c]) > Math.abs(a[i][j])) { i = r; j = c; }
    }
    const off = a[i][j];
    if (Math.abs(off) <= 1e-14 * Math.max(...a.map((row, k) => Math.abs(row[k])), 1e-18)) break;
    const theta = 0.5 * Math.atan2(2 * off, a[j][j] - a[i][i]);
    const c = Math.cos(theta), s = Math.sin(theta);
    const ai = a[i][i], aj = a[j][j];
    a[i][i] = c*c*ai - 2*s*c*off + s*s*aj;
    a[j][j] = s*s*ai + 2*s*c*off + c*c*aj;
    a[i][j] = a[j][i] = 0;
    for (let k = 0; k < size; k++) if (k !== i && k !== j) {
      const x = a[k][i], y = a[k][j];
      a[k][i] = a[i][k] = c*x - s*y;
      a[k][j] = a[j][k] = s*x + c*y;
    }
    const old = vectors[i].clone();
    vectors[i].multiplyScalar(c).addScaledVector(vectors[j], -s);
    vectors[j].multiplyScalar(c).addScaledVector(old, s);
  }
  const order = a.map((row, i) => [row[i], i]).sort((a, b) => a[0] - b[0]);
  if (order[1][0] < tolerance ** 2) throw Error('Auswahl hat keine eindeutige Ebene.');
  return vectors[order[0][1]].normalize();
}

export function fitPlane(points, fixed = [], axis = null) {
  const o = mean(fixed.length ? fixed : points);
  if (axis) return { o, n: axis.clone() };
  const spread = fixed.map(p => p.clone().sub(o)).sort((a,b) => b.lengthSq() - a.lengthSq());
  if (!spread.length || spread[0].length() < tolerance) return { o, n: leastNormal(points, o, axes) };
  const along = spread[0].normalize();
  const normals = spread.slice(1).map(d => along.clone().cross(d)).sort((a,b) => b.lengthSq() - a.lengthSq());
  if (normals.length && normals[0].length() > tolerance) return { o, n: normals[0].normalize() };
  const ref = axes.find(a => Math.abs(a.dot(along)) < 0.8);
  const a = along.clone().cross(ref).normalize();
  return { o, n: leastNormal(points, o, [a, along.clone().cross(a)]) };
}

export function linePoint(a, b, p) {
  const dir = b.clone().sub(a);
  if (dir.length() < tolerance) throw Error('Die Endpunkte fallen zusammen.');
  dir.normalize();
  return a.clone().addScaledVector(dir, p.clone().sub(a).dot(dir));
}
