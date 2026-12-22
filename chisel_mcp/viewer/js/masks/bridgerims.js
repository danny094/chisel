// SPDX-License-Identifier: AGPL-3.0-or-later
// Pick complete rims on the full base cage. Isolation must never invent a border.
import { chains, incidence, validLinks } from './polygeometry.js';
import { edgeKey, endpoints } from './selectpath.js';
import { guarded } from './editguard.js';
import { groupIds } from './facegroups.js';
import { polygonPlan, borderRestriction } from './polygonplan.js';

export function bridgeStamp(m) {
  return JSON.stringify([m.changed || m.created,m.space,m.v,m.faces,groupIds(m),m.edit_guard,
    m.isolation && [...m.isolation.groups],m.mirror,m.mir,m.form_rules,m.modifiers,
    m.rigid,m.smooth,[...(m.cutVerts || [])]]);
}

const selection=selected=>({mode:'e',selected});
function restricted(m,keys) {
  const fixed=guarded(m).points;
  for (const key of keys) {
    if (m.isolation && !m.isolation.e.has(key)) return 'Dieser Rand ist teilweise ausgeblendet.';
    if (endpoints(key).some(i=>fixed.has(i))) return 'Dieser Rand berührt geschützte Punkte.';
  }
  return borderRestriction(m,selection(keys));
}

// Index boundary incidence once per invocation, cache each visited component.
export function rimFinder(m) {
  const table=incidence(m.faces), links=new Map(), cache=new Map();
  for (const [key,uses] of table) if (uses.length===1) {
    for (const i of endpoints(key)) {
      if (!links.has(i)) links.set(i,[]);
      links.get(i).push(key);
    }
  }
  return key=>{
    if (cache.has(key)) return cache.get(key);
    if (table.get(key)?.length!==1) return {error:'Nur offene Randkanten wählen, keine Innenkanten.'};
    const keys=new Set([key]), vertices=new Set();
    for (const k of keys) for (const i of endpoints(k)) {
      if (vertices.has(i)) continue;
      vertices.add(i);
      for (const next of links.get(i)) keys.add(next);
    }
    let error=restricted(m,keys);
    if (!error) {
      const paths=chains([...keys].map(k=>table.get(k)[0]));
      if (paths.length!==1 || paths[0][0]!==paths[0].at(-1) || keys.size<3 ||
          !validLinks(m.faces,vertices)) error='Kein eindeutiger geschlossener Rand. Ketten manuell auswählen.';
      else if (keys.size>256) error='Ein geschlossener Rand darf höchstens 256 Kanten haben.';
    }
    const rim=error ? {error} : {keys};
    for (const k of keys) cache.set(k,rim);
    return rim;
  };
}

export function manualRims(m,keys) {
  if (!keys?.size || restricted(m,keys)) return null;
  const table=incidence(m.faces), edges=[];
  for (const k of keys) {
    const uses=table.get(k);
    if (uses?.length!==1) return null;
    edges.push(uses[0]);
  }
  const paths=chains(edges);
  const parts=paths.map(path=>new Set(path.slice(1).map((v,i)=>edgeKey(path[i],v))));
  if (parts.length===1 && paths[0][0]===paths[0].at(-1)) return {first:parts[0]};
  if (parts.length===2) return {first:parts[0],second:parts[1]};
  return null;
}

export function bridgePair(m,first,second) {
  if (!first || !second) return {error:'Zwei verschiedene Ränder wählen.'};
  if ([...second].some(k=>first.has(k))) return {error:'Dieser Rand ist schon gewählt. Wähle einen anderen.'};
  if (first.size!==second.size) return {error:'Die Ränder brauchen gleich viele Kanten. B erneut wählen.'};
  const keys=new Set([...first,...second]);
  const reason=restricted(m,keys);
  if (reason) return {error:reason};
  const plan=polygonPlan('bridge',m,selection(keys));
  if (!plan) return {error:'Die Ränder lassen sich nicht mit gültigen Quads verbinden.'};
  return {plan};
}
