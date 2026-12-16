// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { incidence } from './polygeometry.js';
import { edgeKey } from './selectpath.js';
import { copyGroup } from './facegroups.js';
import { cleanFaces, compact } from './edit.js';

// Only the active extrusion can contribute a moving cap. Each of its edges
// must join a new side wall to a pre-existing wall with opposite winding.
function internalCaps(faces, mapped, into, extrusion) {
  const remove = new Set();
  if (!extrusion?.faces.length) return remove;
  const uses = incidence(mapped);
  const moving = new Set(extrusion.faces);
  for (const fi of moving) {
    const cap = mapped[fi];
    if (!faces[fi].every(v => into.has(v)) || new Set(cap).size !== cap.length) continue;
    const rim = cap.map((a,i) => uses.get(edgeKey(a,cap[(i+1)%cap.length])));
    const opposite = rim[0].filter(({fi:other}) => {
      if (moving.has(other) || other >= extrusion.originalCount) return false;
      const target = faces[other];
      const start = target.indexOf(cap[0]);
      return start >= 0 && target.length === cap.length && cap.every((v,i) =>
        target[(start-i+target.length)%target.length] === v && !into.has(v));
    });
    if (opposite.length !== 1) continue;
    const target = opposite[0].fi;
    const joined = rim.every(neighbors => {
      const sides = neighbors.filter(n => n.fi !== fi && n.fi !== target);
      return neighbors.length === 4 && sides.length === 2 &&
        sides[0].a === sides[1].b && sides[0].b === sides[1].a &&
        sides.some(n => n.fi >= extrusion.originalCount) &&
        sides.some(n => n.fi < extrusion.originalCount && !moving.has(n.fi));
    });
    if (joined) { remove.add(fi); remove.add(target); }
  }
  return remove;
}

// Apply one target map simultaneously. A mirror pair must agree on both sides;
// a cut point is never an implicit donor or survivor. Explicit merge has its own path.
export function weldPairs(m, pairs, selection, extrusion = null) {
  const candidates = new Map(pairs);
  const into = new Map();
  for (const [a,b] of candidates) {
    if (m.cutVerts?.has(a) || m.cutVerts?.has(b)) continue;
    if (m.mirror && (m.mir[a] !== a || m.mir[b] !== b) && candidates.get(m.mir[a]) !== m.mir[b]) continue;
    into.set(a,b);
  }
  if (!into.size) return 0;
  const mapped = m.faces.map(face => copyGroup(face,face.map(i => into.get(i) ?? i)));
  const remove = internalCaps(m.faces, mapped, into, extrusion);
  m.faces = remove.size ? mapped.filter((_,i) => !remove.has(i)) : mapped;
  cleanFaces(m);
  const survivors = new Set(), rank = new Map();
  m.v.forEach((_,i) => { if (!into.has(i)) { rank.set(i, survivors.size); survivors.add(i); } });
  const selected = [...selection].map(i => rank.get(into.get(i) ?? i)).filter(i => i !== undefined);
  compact(m, survivors);
  selection.clear();
  for (const i of selected) selection.add(i);
  return into.size;
}
