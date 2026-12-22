// SPDX-License-Identifier: AGPL-3.0-or-later
import { $ } from '../core.js';
import { mk } from '../scene.js';
import { groupColor, groupIds, readGroups } from './facegroups.js';
import { separateGroup } from './presetcommit.js';
import { guardConflict, guarded } from './editguard.js';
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
const menu=$('groupMenu');
let current, last, merging = false, target, close, overview;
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
  if (current?.groupPreview || current?.separateRim) { delete current.separateRim; delete current.groupPreview; mk.dirty.add(current.id); }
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
  tool.textContent=tr('Gruppen ▾','Groups ▾');
  overview = () => { open(); panel.open = true; panel.scrollIntoView({block:'nearest'}); };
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
  menu.replaceChildren();
  const body=$('groupBody');
  body.replaceChildren();
  badge.replaceChildren();
  if (scope) {
    make(badge,'span',scope.groups.size + tr(' isoliert',' isolated'));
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
    b.dataset.group=id;
    b.classList.add('group-item');
    b.ariaPressed=String(chosen.has(id));
    b.style.setProperty('--swatch',groupColor(null,id));
    if (protectedGroups.includes(id)) make(b,'small',tr('Geschützt','Protected')).style.color='#d2adff';
    else if (scope) make(b,'small',hidden?tr('Verborgen','Hidden'):tr('Isoliert','Isolated'));
  }
  make(body,'small',tr('Umschalt + Klick wählt mehrere Gruppen.','Shift-click to select multiple groups.'));
  if (!idle) return;
  const section=(de,en)=>make(menu,'h3',tr(de,en));
  const action=(id,label,fn,enabled=true)=>{
    const b=make(menu,'button',label,()=>{
      if (current!==m || tool.disabled) return;
      close(); fn();
    });
    b.dataset.action=id;
    b.disabled=!enabled;
    return b;
  };
  const blocked=[...chosen].some(id=>protectedGroups.includes(id));
  const single=chosen.size===1 ? [...chosen][0] : null;
  const whole=single && faces.length===ids.filter(g=>g===single).length && faces.every(i=>ids[i]===single);
  const caption=chosen.size>1 ? chosen.size+tr(' Gruppen',' groups') : whole ? name(single) :
    faces.length ? faces.length+(faces.length===1?tr(' Fläche',' face'):tr(' Flächen',' faces')) : tr('Keine Flächenauswahl','No faces selected');
  make(menu,'strong',caption);
  section('Auswählen und organisieren','Select and organize');
  action('overview',tr('Gruppenübersicht','Group overview'),overview);
  const commit=plan=>{
    if (!plan || current!==m || mk.joinPending) return;
    resetPreview();
    const before=snapshot(m);
    readGroups(m,plan);
    if (!saveGroups(m)) { readGroups(m,before.face_groups); refresh(m); return; }
    pushHistory(m,{...before,groupsOnly:true});
    delete m.isolation;
    refresh(m);
  };
  const begin=label=>{
    overview();
    merging=true;
    body.replaceChildren();
    make(body,'strong',label);
  };
  const cancel=()=>button(tr('Abbrechen','Cancel'),redraw);
  const choose=(choices,merge)=>{
    begin(merge?tr('Gruppen zusammenführen','Merge groups'):tr('Flächen hinzufügen','Add faces'));
    if (!choices.includes(target)) target=choices[0];
    const label=make(body,'label',tr('Zielgruppe','Target group'));
    const field=make(label,'select','');
    for (const id of choices) field.add(new Option(name(id),String(id)));
    field.value=String(target);
    make(body,'small',tr('Nur die Zuordnung und die Gruppenfarbe ändern sich.','Only group assignments and colors change.'));
    const apply=button(merge?tr('Gruppen zusammenführen','Merge groups'):tr('Flächen zuweisen','Assign faces'),()=>commit(m.groupPreview));
    apply.classList.add('group-primary');
    cancel();
    field.onchange=()=>{
      target=Number(field.value);
      m.groupPreview=groupPlan(m,faces,target,merge?chosen:null);
      apply.disabled=!m.groupPreview;
      mk.dirty.add(m.id);
    };
    field.onchange();
  };
  action('new',tr('Aus Flächen erstellen','Create from faces'),()=>commit(groupPlan(m,faces,'new')),!!faces.length&&!blocked);
  if (!faces.length) make(menu,'small',tr('Dafür zuerst Flächen markieren.','Select faces first.'));
  if (faces.length) {
    const targets=groups.filter(id=>!protectedGroups.includes(id) && (!scope||scope.groups.has(id)) && faces.some(i=>ids[i]!==id));
    action('assign',tr('Flächen hinzufügen …','Add faces…'),()=>choose(targets,false),!blocked&&!!targets.length);
    if (chosen.size) action('remove',tr('Flächen aus Gruppe lösen','Remove faces from group'),()=>commit(groupPlan(m,faces,0)),!blocked);
    if (chosen.size>1) action('merge',tr('Gruppen zusammenführen …','Merge groups…'),()=>choose([...chosen],true),!blocked);
  }
  if (chosen.size || scope) {
    section('Ansicht','View');
    if (scope) action('all',tr('Alle anzeigen','Show all'),()=>{delete m.isolation;refresh(m);});
    else action('isolate',single?tr('Gruppe isolieren','Isolate group'):tr('Gruppen isolieren','Isolate groups'),()=>{
      isolateGroups(m,chosen);
      select(m,ids.flatMap((g,i)=>chosen.has(g)?[i]:[]));
    });
  }
  if (chosen.size || m.edit_guard) {
    section('Schutz','Protection');
    if (chosen.size) {
      const unlock=[...chosen].every(id=>protectedGroups.includes(id));
      action('protect',unlock?tr('Schutz aufheben','Unprotect'):single?tr('Gruppe schützen','Protect group'):tr('Gruppen schützen','Protect groups'),()=>{
        const next=unlock ? protectedGroups.filter(id=>!chosen.has(id)) : [...new Set([...protectedGroups,...chosen])];
        setGuard(m,next,protectedEdges);
      });
    }
    if (m.edit_guard) {
      make(body,'small',tr('Violett · Schutz einschließlich Endpunkten.','Violet · protection includes endpoints.')).style.color='#d2adff';
      button(tr('Allen Schutz aufheben','Release all protection'),()=>setGuard(m,[],[]));
    }
  }
  if (!single) return;
  section('Geometrie','Geometry');
  const inside=new Set(faces), rim=new Set(), other=new Set(), vertices=new Set();
  m.faces.forEach((f,i)=>f.forEach((a,k)=>{
    const key=edgeKey(a,f[(k+1)%f.length]);
    if (inside.has(i)) {rim.add(key);vertices.add(a);}
    else other.add(key);
  }));
  for (const edge of rim) if (!other.has(edge)) rim.delete(edge);
  const fixed=guarded(m).points;
  const reason=!whole?tr('Die gesamte Gruppe in Teile auswählen.','Select the entire group in Parts.'):
    faces.length===m.faces.length?tr('Mindestens eine Fläche muss im Original bleiben.','Leave at least one face in the original.'):
    [...vertices].some(id=>fixed.has(id))?tr('Berührt geschützte Punkte.','Touches protected vertices.'):
    m.mirror||m.rigid||m.smooth?tr('Aktive Bindung verhindert das Abtrennen.','Active binding prevents separation.'):null;
  action('separate',tr('Als eigenes Objekt abtrennen …','Separate as object…'),()=>{
    begin(name(single)+tr(' abtrennen?',' · separate?'));
    m.separateRim=rim;
    mk.dirty.add(m.id);
    const note=make(body,'div','');
    note.className='group-warning';
    make(note,'strong',rim.size?tr('Offene Ränder','Open boundaries'):tr('Getrennte Geometrie','Disconnected geometry'));
    make(note,'small',rim.size?tr('An den markierten Kanten entstehen offene Ränder auf beiden Seiten. Sie werden nicht automatisch geschlossen.',
      'The marked edges will leave open boundaries on both parts. No caps will be added.'):
      tr('Keine gemeinsamen Kanten. Es entstehen keine neuen offenen Ränder.','No shared edges. No new open boundaries.'));
    button(tr('Als Objekt abtrennen','Separate as object'),async()=>{
      if (current!==m || !merging) return;
      resetPreview();
      if (await separateGroup(m,single)) maskStatus(tr('Gruppe als eigenes Objekt abgetrennt.','Group separated as an object.'));
      if (current===m) redraw();
    }).classList.add('group-primary');
    cancel();
  },!reason);
  if (reason) make(menu,'small',reason);
}
