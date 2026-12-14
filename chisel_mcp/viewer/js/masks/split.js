// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { copyGroup } from './facegroups.js';
import { edgeKey, endpoints } from './selectpath.js';

function visit(start, neighbours) {
  const seen = new Set([start]);
  const queue = [start];
  for (let j = 0; j < queue.length; j++) {
    for (const next of neighbours(queue[j])) {
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return seen;
}

// Same coordinate cells as _joined_cage in mask_mesh.py (round half to even).
export function weldCell(p) {
  return [p.x, p.y, p.z].map(c => {
    const q = c / 0.00005;
    const lo = Math.floor(q);
    return q - lo === 0.5 ? lo + Math.abs(lo % 2) : Math.round(q);
  }).join(',');
}

export function planSplit(m, selected, incidence, otherMasks) {
  if (m.mirror) throw Error('Zum Trennen eine ungespiegelte Maske wählen.');
  if (!selected?.size) throw Error('Zuerst einen Kantenpfad auswählen.');
  const chain = new Map();
  for (const key of selected) {
    if (incidence.get(key)?.length !== 2) throw Error('Jede Schnittkante muss genau zwei Flächen verbinden.');
    const [a, b] = endpoints(key);
    for (const [i, j] of [[a, b], [b, a]]) {
      if (!chain.has(i)) chain.set(i, []);
      chain.get(i).push(j);
    }
  }
  const ends = [...chain.keys()].filter(i => chain.get(i).length === 1);
  if (ends.length !== 2 || [...chain.values()].some(nb => nb.length > 2)
      || visit(ends[0], i => chain.get(i)).size !== chain.size)
    throw Error('Eine offene, zusammenhängende Kette ohne Verzweigung wählen.');
  if (m.v.length + chain.size > 20000) throw Error('Der Schnitt überschreitet die Punktgrenze der Maske.');

  const incident = new Map([...chain.keys()].map(i => [i, []]));
  for (const [key, faces] of incidence) {
    for (const i of endpoints(key)) incident.get(i)?.push(faces);
  }
  for (const [i, edges] of incident) {
    const border = edges.filter(f => f.length === 1).length;
    if (border !== (ends.includes(i) ? 2 : 0))
      throw Error('Nur die beiden Endpunkte dürfen am Rand liegen und müssen ihn erreichen.');
    // A manifold fan around each cut vertex is a single connected ring or strip.
    if (edges.some(f => f.length > 2)) throw Error('Der Schnitt berührt eine nichtmannigfaltige Stelle.');
    const fan = new Map();
    for (const fs of edges) for (const f of fs) {
      if (!fan.has(f)) fan.set(f, []);
      fan.get(f).push(...fs);
    }
    if (visit(edges[0][0], f => fan.get(f)).size !== fan.size)
      throw Error('Der Schnitt berührt eine nichtmannigfaltige Stelle.');
  }
  const occupied = new Set([...chain.keys()].filter(i => !m.cutVerts?.has(i)).map(i => weldCell(m.v[i])));
  if (otherMasks.some(o => o.v.some((p, i) => !o.cutVerts?.has(i) && occupied.has(weldCell(p)))))
    throw Error('Der Schnitt berührt einen mit einer anderen Maske verschweißten Punkt.');

  const neighbours = f => {
    const face = m.faces[f], out = [];
    face.forEach((a, j) => {
      const k = edgeKey(a, face[(j + 1) % face.length]);
      if (!selected.has(k)) out.push(...incidence.get(k));
    });
    return out;
  };
  const [left, right] = incidence.get(selected.values().next().value);
  const side = visit(left, neighbours);
  if (side.has(right)) throw Error('Der Pfad muss das Gebiet in genau zwei Seiten teilen.');
  const other = visit(right, neighbours);
  for (const key of selected) {
    const [a, b] = incidence.get(key);
    if (!(side.has(a) && other.has(b) || side.has(b) && other.has(a)))
      throw Error('Der Pfad muss das Gebiet in genau zwei Seiten teilen.');
  }
  const sideVerts = new Set();
  for (const f of side) for (const i of m.faces[f]) sideVerts.add(i);
  if ([...other].some(f => m.faces[f].some(i => !chain.has(i) && sideVerts.has(i))))
    throw Error('Der Schnitt berührt eine nichtmannigfaltige Stelle.');
  return { vertices: [...chain.keys()].sort((a, b) => a - b), side };
}

export function splitBanks(m, plan) {
  const copy = new Map();
  m.cutVerts ||= new Set();
  for (const i of plan.vertices) {
    const j = m.v.length;
    copy.set(i, j);
    m.v.push(m.v[i].clone());
    m.mir.push(j);
    if (m.rigid) m.rigid[j] = m.rigid[i];
    m.cutVerts.add(i);
    m.cutVerts.add(j);
  }
  for (const fi of plan.side) m.faces[fi] = copyGroup(m.faces[fi],m.faces[fi].map(i => copy.get(i) ?? i));
}
