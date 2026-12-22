// SPDX-License-Identifier: AGPL-3.0-or-later
// A transient series on one frozen, object-local surface. Geometry and coverage
// are always relative to that surface, including after lifting the pointer.
import { candidates, fall, gather, plane, creaseOffset } from './brushes.js';

export function fixedBase(mesh, makeSurface) {
  const rest = mesh.pos.slice();
  return {
    rest, normals: mesh.nrm.slice(), surface: makeSurface(rest),
    owner: new Array(rest.length / 3), score: new Float32Array(rest.length / 3), history: new WeakMap(),
  };
}

export function restoreCoverage(base, before) {
  const previous = base.history.get(before);
  if (!previous) return false;
  for (const [i, snapshot] of previous) {
    base.score[i] = snapshot.score;
    base.owner[i] = snapshot.owner;
  }
  base.history.delete(before);
  return true;
}

// Use the nearest position on the swept segment, so that a new press inside
// a groove does not leave a round cap or impose an extra lateral squeeze.
function sweep(mesh, path, a, b, r, strength, ridge, ids, touched) {
  const { rest, normals, score, owner } = path.base;
  let segment;
  const locks = path.locks ?? mesh.effectLocks ?? mesh.native?.mask.bits, mask = mesh.effectLocks ? null : mesh.mask?.bits;
  const end = plane(rest, normals, gather(rest, b, r, ids, mask, locks));
  if (!end) return;
  const [nx, ny, nz] = end.n;
  const u = b[0]-a[0], v = b[1]-a[1], w = b[2]-a[2];
  const length2 = u*u + v*v + w*w;
  for (const i of ids) {
    if (mask?.[i] || locks?.[i] >= 1) continue;
    const o = i*3;
    const x = a[0]-rest[o], y = a[1]-rest[o+1], z = a[2]-rest[o+2];
    const t = length2 ? Math.max(0, Math.min(1, -(x*u+y*v+z*w)/length2)) : 0;
    const dx = x+t*u, dy = y+t*v, dz = z+t*w;
    const d2 = dx*dx + dy*dy + dz*dz;
    if (d2 >= r*r) continue;
    const weight = fall(Math.sqrt(d2)/r);
    const amount = 1 - Math.max(0, locks?.[i] || 0);
    const depth = creaseOffset(r*.12*strength, weight, 1, amount);
    if (depth <= score[i] + r*1e-7) continue;
    if (!path.previous.has(i)) path.previous.set(i, {score: score[i], owner: owner[i]});
    owner[i] = segment ??= { a, b, r, strength, ridge, id: path.id };
    score[i] = depth;
    const pull = .25*weight*strength*amount;
    const h = (ridge ? depth : -depth) - (dx*nx + dy*ny + dz*nz)*pull;
    mesh.pos[o]   = rest[o]   + dx*pull + nx*h;
    mesh.pos[o+1] = rest[o+1] + dy*pull + ny*h;
    mesh.pos[o+2] = rest[o+2] + dz*pull + nz*h;
    touched.push(i);
  }
  return segment;
}

// The phase of the dab lattice starts over on every press. On a curved
// surface even a retraced line then has slightly different chords. Follow
// the winning segments on the frozen mesh until the pointer leaves them.
// Use only segments represented by vertices near this dab. No screen-space
// history, and no retained coordinates from an undone or cancelled stroke.
function resume(path, last, point, ids, side) {
  if (!path.last) path[side] = null;
  const anchor = path[side];
  if (anchor === false) return last;
  const { owner } = path.base;
  const seen = new Set();
  // Enter within one sample interval. A little hysteresis keeps a
  // curved surface from breaking a retrace as the local slope changes.
  const band = path.r * (anchor ? .20 : .15);
  let best = band * band, next = null, beyond = false;
  for (const i of ids) {
    const segment = owner[i];
    if (!segment || seen.has(segment)) continue;
    seen.add(segment);
    const { a, b, r, strength, ridge, id } = segment;
    if (id === path.id || strength !== path.strength || ridge !== path.ridge ||
        Math.abs(r - path.r) > .01 * r) continue;
    const u = b[0]-a[0], v = b[1]-a[1], w = b[2]-a[2];
    const x = point[0]-a[0], y = point[1]-a[1], z = point[2]-a[2];
    const len2 = u*u + v*v + w*w;
    if (!len2) continue;
    const projection = (x*u + y*v + z*w) / len2;
    const t = Math.max(0, Math.min(1, projection));
    const d2 = (x-t*u)**2 + (y-t*v)**2 + (z-t*w)**2;
    if (d2 < best) {
      best = d2;
      // Do not swallow even a short extension past a tip. Treat a
      // predominantly lateral deviation within the band as a retrace.
      // A short interior interval may own no vertex on coarse geometry.
      // Only leave along a tangent at a real stroke end.
      const tip = projection < 0 ? segment.first : segment.last;
      beyond = tip && (projection-t)**2 * len2 > d2 * .5;
      next = [a[0]+t*u, a[1]+t*v, a[2]+t*w];
    }
  }
  if (beyond) {
    path[side] = false;
    return anchor ? next : point;
  }
  path[side] = next || false;
  return next ? null : anchor || point;
}


export function fixedSegment(mesh, path, point) {
  const last = path.last || point, touched = [];
  path.id ??= Symbol();
  if (!path.last) path.tips = {};
  function paint(a, b, side) {
    const ids = candidates(path.base.rest, [a,b], path.r);
    const start = resume(path, a, b, ids, side);
    if (!start) return;
    const segment = sweep(mesh, path, start, b, path.r, path.strength, path.ridge, ids, touched);
    if (!segment) return;
    const previous = path.tips[side];
    segment.first = !previous || (previous.first && previous.a.every((x, j) => x === previous.b[j]));
    segment.last = true;
    if (previous) previous.last = false;
    path.tips[side] = segment;
  }
  paint(last, point, 'direct');
  if (path.mirror) {
    const reflect = ([x,y,z]) => [-x,y,z];
    paint(reflect(last), reflect(point), 'reflected');
  }
  path.last = point;
  return touched;
}
