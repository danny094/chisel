// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { api, ui } from '../core.js';
import { newId } from '../thread-utils.js';

export const tr = (de, en) => window.chiselLang === 'en' ? en : de;
export const xyz = 'XYZ';
export const kinds = () => ({
  multi: tr('Mehrfachachse','Multi-axis'), hinge: tr('Scharnier','Hinge'),
  target: tr('Ziehgriff','Target'), root: tr('Hauptgriff','Root'), end: tr('Freies Ende','Free end')
});
export function joint(kind, p, parent = null) {
  return { id:newId('j'), kind, p, parent:parent?.id || null, size:kind==='root'?38:30,
    color:parent?.color || (kind==='root'?'main':'arm'), min:0, max:90, axis:'Y', axes:xyz,
    reach:2, angles:[0,0,0] };
}
export const find = (s,id=s.selected) => s.nodes.find(n=>n.id===id);
export const posed = s => s.nodes.some(n=>n.angles.some(Boolean));
export const allowed = n => n.kind==='hinge' ? n.axis : n.axes;
export const snapshot = s => ({nodes:s.nodes,positions:s.positions,frames:s.frames,selected:s.selected});
export const dirty = s => JSON.stringify(s.nodes)!==s.saved;
export function start() {
  return {scope:ui.state.reference_scope, revision:'', nodes:[], positions:{}, selected:null,
    undo:[], redo:[], saved:'[]', busy:false, pose:false, simple:false, depth:0,
    tool:null, action:null, message:'', menu:null};
}
export function history(s, backwards) {
  const src=backwards?s.undo:s.redo, dst=backwards?s.redo:s.undo;
  if (!src.length || s.busy) return;
  dst.push(snapshot(s));
  Object.assign(s,src.pop());
}
function errorMessage(err) {
  const code = err.message.split('rig:')[1]?.split(/\W/)[0];
  return ({
    target:tr('Ziel braucht eine eigene Gelenkkette.','Target needs its own joint chain.'),
    short:tr('Faden zu kurz.','Thread too short.'),
    limit:tr('Erst Winkel oder Grenzen anpassen.','Adjust the angle or limits first.'),
    cycle:tr('Keine Schleifen in der Hierarchie.','A hierarchy cannot contain a cycle.'),
    stale:tr('Version gewechselt. Rig neu öffnen.','Version changed. Reopen Rig.'),
    single:tr('Zum Binden ein Mesh und ein gespeichertes Rig verwenden.','Binding requires one mesh and one saved rig.'),
    chain:tr('Drei verbundene Griffe mit Scharnier in der Mitte wählen.','Use three linked grips with a hinge in the middle.'),
    locked:tr('Gewichtsgruppe gesperrt. Keine Gewichte geändert.','Weight group locked. No weights changed.'),
    weights:tr('Gewichte oder Modifikatoren können nicht sicher übernommen werden.','Cannot safely preserve weights or modifiers.'),
    external:tr('Extern bearbeitetes Rig bleibt unverändert.','External rig changes preserved.'),
  })[code] || tr('Rig konnte nicht übernommen werden.','Rig operation failed.');
}

function send({scope,revision,binding,bound,stamp,fixes},action,nodes,goal) {
  return api('/api/rig',{method:'POST',body:JSON.stringify({scope,revision,nodes,action,goal,bind:!!binding&&!bound,stamp,fixes:binding?fixes:[]})});
}
export const sample=(s,nodes,goal)=>send(s,'preview',nodes,goal);

// Nothing is written by previews. Keep the last fully evaluated state as a single undo step.
export async function evaluate(s, action, nodes=s.nodes, selected=s.selected, goal=null) {
  if (s.busy) return;
  s.busy=true;
  try {
    const {scope}=s;
    const result=await send(s,action,nodes,goal);
    if (s.closed || scope!==ui.state?.reference_scope) return;
    if (action==='preview' && JSON.stringify(result.nodes)!==JSON.stringify(s.nodes)) {
      s.spot=null;
      s.undo.push(snapshot(s));
      if (s.undo.length>80) s.undo.shift();
      s.redo.length=0;
    }
    const {nodes:next,positions,frames}=result;
    if(result.skin){
      Object.assign(s,{skin:result.skin,stamp:result.stamp,bound:result.bound});
      if(result.bound){s.binding=null;s.pose=true;s.simple=false;s.fixes=[];s.spot=null;}
    }
    Object.assign(s,{nodes:next,positions,frames,revision:result.revision,selected, message:''});
    if (action!=='preview') s.saved=JSON.stringify(next);
    if (action==='save') s.message=tr('Gespeichert · ','Saved · ')+result.version;
    return true;
  } catch(err) {
    s.message=errorMessage(err);
    return false;
  } finally { s.busy=false; }
}
