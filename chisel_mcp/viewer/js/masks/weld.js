// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { copyGroup } from './facegroups.js';
import { cleanFaces, compact } from './edit.js';

// Apply one target map simultaneously. A mirror pair must agree on both sides;
// a cut point is never an implicit donor or survivor. Explicit merge has its own path.
export function weldPairs(m, pairs, selection) {
  const candidates = new Map(pairs);
  const into = new Map();
  for (const [a,b] of candidates) {
    if (m.cutVerts?.has(a) || m.cutVerts?.has(b)) continue;
    if (m.mirror && (m.mir[a] !== a || m.mir[b] !== b) && candidates.get(m.mir[a]) !== m.mir[b]) continue;
    into.set(a,b);
  }
  if (!into.size) return 0;
  m.faces = m.faces.map(face => copyGroup(face,face.map(i => into.get(i) ?? i)));
  cleanFaces(m);
  const survivors = new Set(), rank = new Map();
  m.v.forEach((_,i) => { if (!into.has(i)) { rank.set(i, survivors.size); survivors.add(i); } });
  const selected = [...selection].map(i => rank.get(into.get(i) ?? i)).filter(i => i !== undefined);
  compact(m, survivors);
  selection.clear();
  for (const i of selected) selection.add(i);
  return into.size;
}
