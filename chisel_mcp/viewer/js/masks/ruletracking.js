// SPDX-License-Identifier: AGPL-3.0-or-later
// Re-identify existing explicit elements after an unrelated edit renumbers the cage.
// An edit that replaces a ruled element without a known successor must be undone.
import { edgeKey } from './selectpath.js';

const baseline = new WeakMap();
const key = ids => ids.slice().sort((a,b) => a-b).join(',');
export function trackRules(m, saved) {
  if (!m.form_rules) { baseline.delete(m); return; }
  baseline.set(m,{ saved, rules: m.form_rules, vertices: m.v.slice(), faces: m.faces.map(f => f.slice()) });
}
export const lastRuleState = m => baseline.get(m)?.saved;
export function reconcileRules(m) {
  const b = baseline.get(m);
  if (!b || b.rules !== m.form_rules || JSON.stringify(b.faces) === JSON.stringify(m.faces)) return;
  const byVertex = new Map(m.v.map((p,i) => [p,i]));
  const byFace = new Map(m.faces.map((f,i) => [key(f),i]));
  const edges = new Set(m.faces.flatMap(f => f.map((a,i) => edgeKey(a,f[(i+1)%f.length]))));
  const mapVertex = i => byVertex.get(b.vertices[i]);
  const mapFace = fi => byFace.get(key(b.faces[fi].map(mapVertex)));
  const rules = { free: b.rules.free.map(mapFace), planes: b.rules.planes.map(p => p.map(mapFace)),
    lines: b.rules.lines.map(line => line.map(mapVertex)) };
  if ([...rules.free,...rules.planes.flat(),...rules.lines.flat()].includes(undefined) ||
      rules.lines.some(line => line.slice(1).some((j,i) => !edges.has(edgeKey(line[i],j)))))
    throw Error('Bearbeitung ersetzt ein geregeltes Element. Zuerst seine Bindung oder Formregel lösen.');
  m.form_rules = rules;
}
