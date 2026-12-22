// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { edgeKey } from './selectpath.js';
import { freeMesh } from './workmode.js';
import { stamp } from './polystamp.js';
import { incidence, chains } from './polygeometry.js';
import { bridge, fill } from './polybridge.js';
import { dissolveVertices } from './polydissolve.js';
import { dissolve, poke } from './polyfaces.js';
import { readGroups, groupId } from './facegroups.js';

const planners = new Map([['stamp',stamp],['dissolve',dissolve],['poke',poke],['bridge',bridge],['fill',fill]]);
export function eligible(m,sel) {
  return freeMesh(m) && sel?.selected.size && !m.mirror &&
    !m.smooth && !m.straight && !m.rigid?.some(i=>i>=0) && !m.cutVerts?.size;
}

// Poke and stamp only replace selected faces. Never infer a successor for a ruled face
// or change a straight chain. Surviving face and vertex IDs are mapped below.
export function touchesRule(m,selected) {
  const r=m.form_rules;
  if (!r) return false;
  if (r.free.some(i=>selected.has(i)) || r.planes.some(p=>p.some(i=>selected.has(i)))) return true;
  if (!r.lines.length) return false;
  const touched=new Set([...selected].flatMap(i=>m.faces[i]));
  return r.lines.some(line=>line.some(i=>touched.has(i)));
}

export function polygonPlan(key,m,sel,options) {
  if (key==='dissolveVerts') {
    if (!freeMesh(m) || sel?.mode!=='v' || !sel.selected.size || sel.loose?.size) return null;
    return dissolveVertices(m,sel.selected);
  }
  const border=key==='bridge' || key==='fill';
  // Both operations append only. A free face tag is not a plane constraint.
  if (border) {
    if (!freeMesh(m) || sel?.mode!=='e' || !sel.selected.size || sel.loose?.size ||
        borderRestriction(m,sel)) return null;
  } else if (key==='dissolve') {
    if (!freeMesh(m) || sel?.mode!=='f' || !sel.selected.size || sel.loose?.size ||
        m.smooth || m.straight || m.rigid?.some(i=>i>=0) || m.form_rules) return null;
    if (m.mirror && [...sel.selected].some(i=>m.faces[i].some(v=>m.mir[v]!==v))) return null;
  } else {
    if (!eligible(m,sel) || sel.mode!=='f') return null;
    if (m.form_rules && ((key!=='poke' && key!=='stamp') || touchesRule(m,sel.selected))) return null;
  }
  const plan=planners.get(key)?.(m,sel.selected,options);
  if (key==='dissolve' && plan) return dissolveVertices(m,options?.straight ? plan.faces[0] : null,plan);
  return plan;
}

// An append leaves existing indices intact. Protect all rules incident to the rim.
function pairedBorder(m,sel) {
  return m.mirror && [...sel.selected].some(id=>id.split(',').map(Number).some(i=>m.mir[i]!==i));
}
function ruledBorder(m,sel) {
  const verts=new Set([...sel.selected].flatMap(id=>id.split(',').map(Number)));
  if ([...verts].some(v=>m.rigid?.[v]>=0 || m.cutVerts?.has(v)) ||
      m.smooth?.points?.some(i=>verts.has(i))) return true;
  if (!m.form_rules) return false;
  const r=m.form_rules;
  return r.lines.some(line=>line.some(i=>verts.has(i))) ||
    r.planes.flat().some(i=>m.faces[i].some(v=>verts.has(v)));
}

export function borderRestriction(m,sel) {
  if (sel?.mode!=='e' || !sel.selected.size) return '';
  if (!m.space || !m.grouped) return 'Freies Polygonnetz erforderlich. Bei Retopo mit F auf den Lochrand zeigen.';
  if (sel.loose?.size) return 'Nur die Kanten des Lochrands wählen.';
  if (pairedBorder(m,sel)) return 'Der Rand hat gespeicherte Spiegelpartner. Einseitiges Füllen ist gesperrt.';
  if (ruledBorder(m,sel))
    return 'Rand durch Bindung, Schnitt oder Formregel geschützt.';
  return '';
}

export function borderHint(m,sel) {
  if (sel?.mode!=='e' || !sel.selected.size) return '';
  const restricted=borderRestriction(m,sel);
  if (restricted) return restricted;
  const edges=incidence(m.faces), border=[];
  for (const id of sel.selected) {
    const uses=edges.get(id);
    if (uses?.length!==1) return 'Nur offene Randkanten wählen, keine Innenkanten.';
    border.push(uses[0]);
  }
  const paths=chains(border);
  if (paths.length===1 && paths[0][0]===paths[0].at(-1))
    return 'Füllen braucht einen freien, ebenen Lochrand mit bis zu 64 Kanten und sichtbarer Mitte.';
  return 'Zwei passende offene Ränder mit gleich vielen Kanten oder einen ganzen Lochrand wählen.';
}

// Only shown for an unavailable stamp on an otherwise eligible polygon selection.
export function stampHint(m,sel) {
  if (!eligible(m,sel) || sel.mode!=='f') return '';
  return touchesRule(m,sel.selected)
    ? 'Stanzen: Auswahl berührt eine Formregel oder Flächenbindung.'
    : 'Stanzen braucht einen zusammenhängenden, ebenen Bereich einer Gruppe mit Platz für die Kontur.';
}

// Build detached arrays before committing. Only retire vertices internal to the selected patch.
export function polygonResult(m,plan) {
  const {remove,points,groups,retire}=plan;
  const kept=[], faceMap=new Map();
  m.faces.forEach((face,i)=>{
    if (!remove.has(i)) { faceMap.set(i,kept.length); kept.push(face); }
  });
  const v=m.v.slice(), mir=m.mir.slice();
  for (const c of points) {
    mir.push(v.length);
    v.push(Object.assign(m.v[0].clone(),c));
  }
  const result={v,mir,faces:kept.concat(plan.faces),grouped:true};
  const index=new Map();
  if (retire?.size) {
    result.v=v.filter((_,i)=>{
      if (retire.has(i)) return false;
      index.set(i,index.size);
      return true;
    });
    result.mir=[...index].map(([old,i])=>index.get(mir[old]) ?? i);
    result.faces=result.faces.map(f=>f.filter(i=>!retire.has(i)).map(i=>index.get(i)));
    if (m.cutVerts?.size) result.cutVerts=new Set([...m.cutVerts].map(i=>index.get(i)));
    if (m.rigid) result.rigid=m.rigid.filter((_,i)=>index.has(i));
  }
  if (m.form_rules) {
    const r=m.form_rules;
    const face=i=>faceMap.get(i), vertex=i=>retire?.size ? index.get(i) : i;
    result.form_rules={
      free:r.free.map(face),
      planes:r.planes.map(p=>p.map(face)),
      lines:r.lines.map(line=>line.map(vertex)),
    };
  }
  // A polygon replacement has no split-edge successors. Follow only the
  // surviving original endpoints; never guess across a new triangulation.
  if (m.modifiers?.length) {
    const edges=incidence(result.faces);
    const vertex=i=>retire?.size ? index.get(i) : i;
    result.modifiers=m.modifiers.map(mod=>({...mod,edges:mod.edges
      .map(([a,b])=>[vertex(a),vertex(b)])
      .filter(([a,b])=>a!=null && b!=null && edges.has(edgeKey(a,b)))}))
      .filter(mod=>mod.edges.length);
  }
  readGroups(result,kept.map(groupId).concat(groups));
  return {result,ids:plan.faces.map((_,i)=>kept.length+i)};
}
