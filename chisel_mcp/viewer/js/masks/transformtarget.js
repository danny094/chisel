// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { raycaster } from '../notes.js';
import { mk } from '../scene.js';
import { movingIndices } from './proportional.js';
import { referenceFace } from './transformplane.js';
import { faceTriangles } from './draw.js';
import { edgesOf, screenOf } from './pick.js';
import { inView, maskVisible } from './snap.js';
import { rayFrom } from './surface.js';

// Freeze eligible cage geometry for this gesture. Moving vertices, their partners and
// incident primitives cannot attract themselves. B can also pick the original source.
export function targetField(md, kind, base) {
  const skip = new Set(movingIndices(md).flatMap(i => [i, md.m.mirror ? md.m.mir[i] : i]));
  const field = [];
  for (const m of mk.list) {
    if (!maskVisible(m) || !mk.views.get(m.id)?.visible) continue;
    const own = m === md.m;
    const result = mk.views.get(m.id).userData.evaluated;
    const v = result ? result.v : own ? md.before.v : m.v;
    const faces = result ? result.faces : own ? md.before.faces : m.faces;
    const allow = ids => base || !own || ids.every(i => result ? result.baseVertex.has(i) && !skip.has(result.baseVertex.get(i)) : !skip.has(i));
    if (kind === 'point') {
      v.forEach((p,i) => { if (allow([i])) field.push({p:p.clone()}); });
    } else if (kind === 'edge' || kind === 'direction') {
      for (const key of edgesOf({faces}).keys()) {
        const ids = key.split(',').map(Number);
        if (!allow(ids)) continue;
        const [a,b] = ids.map(i => v[i].clone());
        if (kind === 'direction' || a.distanceToSquared(b) > 1e-20) field.push({a,b,edge:b.clone().sub(a).normalize()});
      }
    } else {
      for (const f of faces) {
        if (!allow(f)) continue;
        const ref = kind === 'plane' ? referenceFace(f.map(i => v[i])) : null;
        if (kind === 'plane' && !ref) continue;
        for (const ids of faceTriangles({v},f)) {
          const [a,b,c] = ids.map(i => v[i].clone());
          const normal = b.clone().sub(a).cross(c.clone().sub(a));
          if (normal.lengthSq() > 1e-24) field.push({a,b,c,normal:ref?.normal || normal.normalize(),ref});
        }
      }
    }
  }
  return field;
}

export function pickTarget(md, ev, kind, base = false) {
  md.fields ||= new Map();
  const key = kind + (base ? '-base' : '');
  if (!md.fields.has(key)) md.fields.set(key,targetField(md,kind,base));
  rayFrom(ev);
  const ray = raycaster.ray.clone(); // inView also raycasts
  const hit = new THREE.Vector3();
  let best = null, bestPixels = kind === 'point' ? 14 : 10, bestDepth = Infinity;
  const directions = [];
  for (const el of md.fields.get(key)) {
    if (el.normal) {
      if (!ray.intersectTriangle(el.a,el.b,el.c,false,hit)) continue;
    } else if (kind === 'direction' && !el.edge.lengthSq()) hit.copy(el.a);
    else if (el.edge) ray.distanceSqToSegment(el.a,el.b,undefined,hit);
    else hit.copy(el.p);
    const [x,y,z] = screenOf(hit);
    const pixels = el.normal ? 0 : Math.hypot(x-ev.clientX,y-ev.clientY);
    if (kind === 'direction') {
      if (z >= -1 && z <= 1 && pixels <= 10 && inView(hit))
        directions.push({p:hit.clone(),a:el.a,b:el.b,pixels,z});
      continue;
    }
    if (z < -1 || z > 1 || pixels > bestPixels + 1e-6 ||
        (Math.abs(pixels-bestPixels) < 1e-6 && z >= bestDepth) || !inView(hit)) continue;
    best = {p:hit.clone(), edge:el.edge, normal:el.normal, ref:el.ref};
    bestPixels = pixels;
    bestDepth = z;
  }
  if (kind === 'direction') {
    directions.sort((a,b) => a.pixels-b.pixels || a.z-b.z);
    const first = directions[0];
    if (!first) return null;
    first.ambiguous = directions.slice(1).some(other => other.pixels-first.pixels <= 1 &&
      Math.abs(other.z-first.z) < 1e-5);
    return first;
  }
  return best;
}

// A vertex contributes its axis coordinate. For an edge use the closest point of
// the two infinite lines; for a face intersect the motion line with the target plane.
export function snapDelta(source, target, axis) {
  const r = target.p.clone().sub(source);
  if (!axis) return r;
  let t = r.dot(axis);
  if (target.edge) {
    const dot = axis.dot(target.edge);
    if (Math.abs(dot) < 1-1e-4) t = (t-dot*r.dot(target.edge))/(1-dot*dot);
  } else if (target.normal) {
    const dot = axis.dot(target.normal);
    if (Math.abs(dot) > 1e-4) t = r.dot(target.normal)/dot;
  }
  return axis.clone().multiplyScalar(t);
}
