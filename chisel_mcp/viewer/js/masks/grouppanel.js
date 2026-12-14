// SPDX-License-Identifier: AGPL-3.0-or-later
import { $ } from '../core.js';
import { mk } from '../scene.js';
import { groupColor, groupIds, readGroups } from './facegroups.js';
import { guardConflict } from './editguard.js';
import { edgeKey, endpoints } from './selectpath.js';
import { groupPlan, isolateGroups } from './groupview.js';
import { pushHistory, snapshot } from './edit.js';
import { saveGroups } from './save.js';
import { setElements, selectionFor } from './selection.js';
import { updateMaskBar, setSelMode, maskStatus } from './bar.js';
import { freeMesh } from './workmode.js';

const en = window.chiselLang === 'en';
const tr = (de,english) => en ? english : de;
const name = id => tr('Gruppe ','Group ') + id;
const panel = $('faceGroups'), badge = $('groupScope'), tool = $('groupTool');
const make = (parent, tag, text, click) => {
  const el = document.createElement(tag);
  el.textContent = text;
  if (click) { el.type = 'button'; el.onclick = click; el.className = 'edit-chip'; }
  parent.append(el);
  return el;
};
let current, last, merging = false, target, close;
const edgeTool=$('guardEdge');
function setGuard(m,groups,edges) {
  const next=groups.length || edges.length ? {groups,edges} : null;
  if (guardConflict(m,next)) {
    maskStatus('Vorhandener Bevel berührt den Schutzbereich. Erst den Bevel anpassen.',true);
    return;
  }
  const before=snapshot(m);
  m.edit_guard=next;
  if (saveGroups(m)) pushHistory(m,{...before,groupsOnly:true});
  else m.edit_guard=before.edit_guard;
  refresh(m);
}
function resetPreview() {
  merging = false;
  if (current?.groupPreview) { delete current.groupPreview; mk.dirty.add(current.id); }
}
function refresh(m) {
  last = null;
  mk.hover = mk.pathPreview = mk.pick = null;
  mk.dirty.add(m.id);
  mk.visDirty = true;
  updateMaskBar();
}
function select(m,ids) {
  setSelMode('f');
  setElements(m,ids,ids[0] ?? null);
  refresh(m);
}
export function installGroups(open, dismiss) {
  close=dismiss;
  tool.onclick = () => { open(); panel.open = true; panel.scrollIntoView({block:'nearest'}); };
  document.addEventListener('pointerdown',e => {
    if (merging && !panel.contains(e.target)) { resetPreview(); refresh(current); }
  },true);
  window.addEventListener('keydown',e => {
    if (merging && !['Tab','Enter','ArrowUp','ArrowDown'].includes(e.key)) {
      resetPreview(); refresh(current);
      if (e.key==='Escape') { e.preventDefault(); e.stopImmediatePropagation(); }
    }
  },true);
}
export function renderGroups(m, idle) {
  if (!freeMesh(m)) m = null;
  if (current !== m) {
    resetPreview();
    if (current?.isolation) { delete current.isolation; mk.dirty.add(current.id); }
    current=m; last=null;
  }
  tool.hidden = panel.hidden = !m;
  tool.disabled = !idle;
  badge.hidden = !m?.isolation;
  if (!m) {edgeTool.hidden=true;return;}
  const selection = selectionFor(m);
  const faces = selection?.mode==='f' ? [...selection.selected] : [];
  const ids = groupIds(m);
  const groups = [...new Set(ids.filter(Boolean))].sort((a,b)=>a-b);
  const chosen = new Set(faces.map(i=>ids[i]).filter(Boolean));
  const scope = m.isolation;
  const selectedEdges=selection?.mode==='e' ? [...selection.selected] : [];
  const key = JSON.stringify([idle,ids,faces,selectedEdges,scope && [...scope.groups],selection?.mode,m.edit_guard]);
  if (key===last) return;
  last=key;
  resetPreview();
  const protectedGroups=m.edit_guard?.groups || [];
  const protectedEdges=m.edit_guard?.edges || [];
  const pinned=new Set(protectedEdges.map(([a,b])=>edgeKey(a,b)));
  edgeTool.hidden=!selectedEdges.length;
  edgeTool.disabled=!idle;
  const release=selectedEdges.every(e=>pinned.has(e));
  edgeTool.textContent=release ? tr('Kantenschutz aufheben','Release edge protection') : tr('Kante schützen','Protect edge');
  edgeTool.onclick=()=>{
    close();
    for (const edge of selectedEdges) release ? pinned.delete(edge) : pinned.add(edge);
    setGuard(m,protectedGroups,[...pinned].map(endpoints));
  };
  const body=$('groupBody');
  body.replaceChildren();
  badge.replaceChildren();
  if (scope) {
    make(badge,'span',scope.groups.size + tr(' isoliert · Grundnetz',' isolated · base mesh'));
    make(badge,'button',tr('Alles zeigen','Show all'),()=>{ delete m.isolation; refresh(m); }).disabled=!idle;
  }
  const button=(label,fn,allowed=true)=>{
    const b=make(body,'button',label,fn);
    b.disabled=!idle || !allowed;
    return b;
  };
  const redraw=()=>{last=null;renderGroups(m,idle);};
  for (const id of groups) {
    const hidden=scope && !scope.groups.has(id);
    const b=button(name(id),e=>{
      const set=new Set(e.shiftKey?chosen:[]);
      if (!set.delete(id)) set.add(id);
      select(m,ids.flatMap((g,i)=>set.has(g)?[i]:[]));
    },!hidden);
    b.classList.add('group-item');
    b.ariaPressed=String(chosen.has(id));
    b.style.setProperty('--swatch',groupColor(null,id));
    if (protectedGroups.includes(id)) make(b,'small',tr('Geschützt','Protected')).style.color='#d2adff';
    else if (scope) make(b,'small',hidden?tr('Verborgen','Hidden'):tr('Isoliert','Isolated'));
  }
  make(body,'small',tr('Umschalt + Klick wählt mehrere Gruppen.','Shift-click to select multiple groups.'));
  if (!idle) return;
  if (m.edit_guard) {
    make(body,'small',tr('Violett · Schutz im Edit-Grundnetz inkl. Endpunkten. Bevel spart angrenzende Kanten aus.',
      'Violet · Edit cage protection includes endpoints. Bevel skips adjacent edges.')).style.color='#d2adff';
    button(tr('Allen Schutz aufheben','Release all protection'),()=>setGuard(m,[],[]));
  }
  if (chosen.size) {
    const unlock=[...chosen].every(id=>protectedGroups.includes(id));
    button(unlock?tr('Gruppenschutz aufheben','Unprotect groups'):tr('Gruppe schützen','Protect group'),()=>{
      const next=unlock ? protectedGroups.filter(id=>!chosen.has(id)) : [...new Set([...protectedGroups,...chosen])];
      setGuard(m,next,protectedEdges);
    });
  }
  if (chosen.size && !scope) button(tr('Auswahl isolieren','Isolate groups'),()=>{
    isolateGroups(m,chosen);
    select(m,[]);
  });
  const showTarget=(choices,change)=>{
    if (!choices.includes(target)) target=choices[0];
    const label=make(body,'label',tr('Zielgruppe','Target group'));
    const field=make(label,'select','');
    for (const id of choices) field.add(new Option(name(id),String(id)));
    field.value=String(target);
    field.onchange=()=>{ target=Number(field.value); change(); };
  };
  const commit=plan=>{
    if (!plan || current!==m) return;
    resetPreview();
    const before=snapshot(m);
    readGroups(m,plan);
    if (!saveGroups(m)) { readGroups(m,before.face_groups); refresh(m); return; }
    pushHistory(m,{...before,groupsOnly:true});
    delete m.isolation;
    refresh(m);
  };
  if ([...chosen].some(id=>protectedGroups.includes(id))) {
    make(body,'small',tr('Zum Umgruppieren erst den Gruppenschutz aufheben.','Release group protection before reassigning.'));
    return;
  }
  if (chosen.size>1) button(tr('Gruppen zusammenführen …','Merge groups…'),()=>{
    body.replaceChildren();
    merging=true;
    const show=()=>{
      m.groupPreview=groupPlan(m,faces,target,chosen);
      mk.dirty.add(m.id);
    };
    make(body,'strong',tr('Vorschau · Nur die Zuordnung ändert sich','Preview · Only face assignments change'));
    showTarget([...chosen],show);
    show();
    button(tr('Gruppen zusammenführen','Merge groups'),()=>commit(m.groupPreview)).classList.add('group-primary');
    button(tr('Abbrechen','Cancel'),redraw);
  });
  if (faces.length) {
    make(body,'strong',faces.length+tr(' ausgewählt',' selected'));
    button(tr('Gruppe erstellen','Create group'),()=>commit(groupPlan(m,faces,'new')));
    const targets=groups.filter(id=>!protectedGroups.includes(id) && (!scope||scope.groups.has(id)));
    if (targets.length) {
      showTarget(targets,redraw);
      button(tr('Zu Gruppe hinzufügen','Add to group'),()=>commit(groupPlan(m,faces,target)),faces.some(i=>ids[i]!==target));
    }
    if (chosen.size) button(tr('Aus Gruppe lösen','Remove from group'),()=>commit(groupPlan(m,faces,0)));
  } else make(body,'small',tr('Zum Zuweisen Flächen auswählen.','Select faces to assign them.'));
}
