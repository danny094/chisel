// SPDX-License-Identifier: AGPL-3.0-or-later
import { distance, fitPlane, linePoint, projected, tolerance } from './rulegeometry.js';
import { edgeKey, endpoints, topology } from './selectpath.js';

export const emptyRules = () => ({ free: [], planes: [], lines: [] });
export const corners = (m, faces) => [...new Set(faces.flatMap(i => m.faces[i]))];
const faceKey = ids => ids.slice().sort((a,b) => a-b).join(',');
const fail = message => { throw Error(message); };

export function checkShape(m, rules = m.form_rules, positions = m.v) {
  if (!rules) return;
  for (const patch of rules.planes) {
    const pts = corners(m, patch).map(i => positions[i]);
    const q = fitPlane(pts);
    if (pts.some(p => Math.abs(distance(q, p)) > tolerance)) fail('Konflikt mit einer geschützten Ebene.');
  }
  for (const chain of rules.lines) {
    const pts = chain.map(i => positions[i]);
    const a = pts[0], b = pts.at(-1), direction = b.clone().sub(a);
    let last = -Infinity;
    for (const p of pts) {
      const t = direction.dot(p.clone().sub(a)) / direction.lengthSq();
      if (p.distanceTo(linePoint(a, b, p)) > tolerance || t <= last) fail('Konflikt mit einer geraden Kantenkette.');
      last = t;
    }
  }
}

export function rulePosition(m, i, p) {
  const rules = m.form_rules;
  if (!rules) return null;
  let q = p.clone(), affected = false;
  const constraints = [];
  for (const patch of rules.planes) {
    const ids = corners(m, patch);
    if (!ids.includes(i)) continue;
    const plane = fitPlane(ids.map(k => m.v[k]));
    constraints.push(v => projected(plane, v));
  }
  for (const chain of rules.lines) if (chain.includes(i)) {
    const a = m.v[chain[0]], b = m.v[chain.at(-1)];
    constraints.push(v => linePoint(a, b, v));
  }
  for (const apply of constraints) { q = apply(q); affected = true; }
  if (constraints.some(apply => q.distanceTo(apply(q)) > tolerance)) return m.v[i].clone();
  return affected || rules.free.some(f => m.faces[f]?.includes(i)) ? q : null;
}

function orderedChain(edges) {
  const adj = new Map();
  for (const key of edges) {
    const [a,b] = endpoints(key);
    for (const [i,j] of [[a,b],[b,a]]) {
      if (!adj.has(i)) adj.set(i, []);
      adj.get(i).push(j);
    }
  }
  const ends = [...adj.keys()].filter(i => adj.get(i).length === 1);
  if (ends.length !== 2 || [...adj.values()].some(nb => nb.length > 2)) fail('Eine offene, unverzweigte Kette wählen.');
  const chain = [ends[0]];
  while (true) {
    const next = adj.get(chain.at(-1)).find(i => i !== chain.at(-2));
    if (next === undefined) break;
    chain.push(next);
  }
  if (chain.length !== adj.size) fail('Nur eine zusammenhängende Kette wählen.');
  return chain;
}

export function domains(m, ids, edges) {
  if (!ids?.size) fail(edges ? 'Erst die Kanten der Kette wählen.' : 'Erst die Flächen des Bereichs wählen.');
  const graph = topology(m.v.length, m.faces, edges ? 'e' : 'f');
  const start = ids.values().next().value, todo = [start], seen = new Set(todo);
  for (let k = 0; k < todo.length; k++) for (const j of graph.next(todo[k])) {
    if (ids.has(j) && !seen.has(j)) { seen.add(j); todo.push(j); }
  }
  if (seen.size !== ids.size) fail('Einen zusammenhängenden Bereich wählen.');
  const first = edges ? orderedChain(ids) : [...ids];
  if (!m.mirror) return [first];
  const twins = new Map(m.faces.map((f,i) => [faceKey(f),i]));
  let second;
  if (edges) {
    second = first.map(i => m.mir[i]);
    if (second.slice(1).some((i,k) => !graph.has(edgeKey(second[k],i)))) fail('Gespiegelte Kante fehlt.');
  } else second = first.map(i => twins.get(faceKey(m.faces[i].map(j => m.mir[j]))));
  if (second.includes(undefined)) fail('Gespiegelte Fläche fehlt.');
  if (faceKey(first) === faceKey(second)) return [first];
  if (!edges && second.some(i => ids.has(i))) fail('Spiegelseiten einzeln oder vollständig wählen.');
  return [first, second];
}

export function planRules(m, selected, action, axis, otherBorder = new Set(), moveBorder = false, attachPoint = null) {
  const edge = action === 'straight' || action === 'releaseLine', groups = domains(m, selected, edge);
  const rules = structuredClone(m.form_rules || emptyRules()), moves = new Map();
  const boundary = new Set(otherBorder);
  const activeFaces = new Set(groups.flat());
  if (!edge) for (const [fi,f] of m.faces.entries()) if (!activeFaces.has(fi)) for (const i of f) boundary.add(i);
  if (edge) for (const chain of groups) for (const i of chain.slice(1,-1)) {
    const k = chain.indexOf(i), along = new Set([chain[k-1], chain[k+1]]);
    if (m.faces.some(f => {
      const n = f.indexOf(i);
      return n >= 0 && (!along.has(f[(n+1)%f.length]) || !along.has(f[(n+f.length-1)%f.length]));
    })) boundary.add(i);
  }
  let conflict = false;
  function propose(i,p) {
    if (p.distanceTo(m.v[i]) <= tolerance) return;
    if (boundary.has(i)) conflict = true;
    if (moves.has(i) && moves.get(i).distanceTo(p) > tolerance) fail('Widersprüchliche Ziele am Spiegelrand.');
    if (m.mirror && m.mir[i] === i && Math.abs(m.v[i].x) < tolerance && Math.abs(p.x) > tolerance) fail('Konflikt mit der Spiegelmitte.');
    const legacy = m.planes?.[m.rigid?.[i]];
    if (legacy && Math.abs(distance(legacy,p)) > tolerance) fail('Konflikt mit einer vorhandenen Ebene.');
    moves.set(i,p);
  }
  for (const group of groups) {
    const ids = edge ? group : corners(m, group);
    const pts = ids.map(i => m.v[i]);
    if (action === 'free' || action === 'surface') {
      const free = new Set(rules.free);
      for (const fi of group) action === 'free' ? free.add(fi) : free.delete(fi);
      rules.free = [...free];
      if (action === 'surface' && attachPoint) for (const i of ids) {
        if (boundary.has(i) || m.planes?.[m.rigid?.[i]]) continue;
        if (rules.planes.some(patch => patch.some(fi => m.faces[fi].includes(i))) || rules.lines.some(line => line.includes(i))) continue;
        propose(i,attachPoint(m.v[i]));
      }
    } else if (action === 'releaseLine') {
      rules.lines = rules.lines.filter(line => faceKey(line) !== faceKey(group));
    } else if (action === 'straight') {
      for (let k = 1; k < ids.length-1; k++) propose(ids[k],linePoint(pts[0],pts.at(-1),pts[k]));
      if (!rules.lines.some(line => faceKey(line) === faceKey(group))) rules.lines.push(group);
    } else if (action === 'protect') {
      const q = fitPlane(pts);
      if (pts.some(p => Math.abs(distance(q,p)) > tolerance)) fail('Der Bereich ist gekrümmt. Zuerst gezielt planarisieren.');
      const overlap = rules.planes.find(p => p.some(i => group.includes(i)));
      if (overlap && faceKey(overlap) !== faceKey(group)) fail('Bereich überschneidet eine geschützte Ebene.');
      if (!overlap) rules.planes.push(group);
    } else if (action === 'release') {
      rules.planes = rules.planes.map(p => p.filter(i => !group.includes(i))).filter(p => p.length);
    } else {  // flatten ("Planarisieren"), like Blender's Flatten: a one-off move, no rule ("Ebene schützen" adds one)
      const fixed = ids.filter(i => boundary.has(i)).map(i => m.v[i]);
      let q = fitPlane(pts, [], axis);
      if (fixed.length && !moveBorder) {
        const constrained = fitPlane(pts, fixed, axis);
        if (fixed.every(p => Math.abs(distance(constrained,p)) <= tolerance)) q = constrained;
      }
      ids.forEach((i,k) => propose(i,projected(q,pts[k])));
    }
  }
  if (groups.length === 2 && moves.size) {
    const source = edge ? groups[0] : corners(m,groups[0]);
    for (const i of source) {
      const j = m.mir[i];
      if (j === i || (!moves.has(i) && !moves.has(j))) continue;
      const twin = (moves.get(i) || m.v[i]).clone(); twin.x = -twin.x;
      if (moves.has(j) && moves.get(j).distanceTo(twin) > tolerance) fail('Die Ziele der Spiegelpartner widersprechen sich.');
      propose(j,twin);
    }
  }
  const positions = m.v.map((p,i) => moves.get(i) || p);
  checkShape(m,rules,positions);
  const unbind = new Set();
  if (action === 'release' && m.rigid) {
    const retained = new Set();
    m.faces.forEach((f,fi) => {
      const id = m.rigid[f[0]];
      if (!activeFaces.has(fi) && id >= 0 && f.every(i => m.rigid[i] === id)) for (const i of f) retained.add(i);
    });
    for (const fi of activeFaces) {
      const f = m.faces[fi], id = m.rigid[f[0]];
      if (id >= 0 && f.every(i => m.rigid[i] === id && retained.has(i)))
        fail('Die alte Punktebene ist rundum geteilt. Angrenzende Flächen mit auswählen.');
      for (const i of f) if (m.rigid[i] >= 0 && !retained.has(i)) unbind.add(i);
    }
  }
  return { rules, moves, groups, conflict, edge, positions, unbind };
}
