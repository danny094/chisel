// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { vp } from '../scene.js';
import { tr, kinds, find, dirty, allowed, xyz, posed } from './model.js';

function panel(tag,name,parent=vp) {
  const el=document.createElement(tag);
  el.className=name;
  el.dataset.noi18n='';
  if(parent) parent.append(el);
  else vp.before(el);
  return el;
}
const tray=panel('aside','rig-ui rig-tray edit-shelf',null);
const props=panel('section','rig-ui rig-props');
const note=panel('div','rig-ui rig-note');
const radial=panel('div','rig-ui rig-menu');
const btn=(action,name,active=false,disabled=false)=>`<button type="button" data-rig-action="${action}" aria-pressed="${active}" ${disabled?'disabled':''}>${name}</button>`;
function field(key,label,value,unit='',step='any') {
  return `<label>${label}<input type="number" step="${step}" data-field="${key}" value="${+value.toFixed(3)}">${unit}</label>`;
}
function select(key,label,value,choices) {
  return `<label>${label}<select data-field="${key}">${Object.entries(choices).map(([k,v])=>
    `<option value="${k}" ${k===value?'selected':''}>${v}</option>`).join('')}</select></label>`;
}
function settings(s,n) {
  const hinge=n.kind==='hinge', target=n.kind==='target', end=n.kind==='end';
  const axisOpts={X:'X',Y:'Y',Z:'Z'};
  let html='<strong>'+kinds()[n.kind]+'</strong>';
  if(end) return html+'<p>'+tr('G · Ende bewegen','G · Move end')+'</p>';
  html+=field('size',tr('Griff Ø','Grip Ø'),n.size,'px',1);
  if(!s.pose) html+=select('color',tr('Kette','Chain'),n.color,{
    arm:tr('Arm','Arm'),leg:tr('Bein','Leg'),main:tr('Hauptfaden','Main thread')});
  if(hinge) {
    html+=select('axis',tr('Lokale Achse','Local axis'),n.axis,axisOpts)+
      field('min','Min',n.min,'°')+field('max','Max',n.max,'°');
  } else if(target) {
    html+=field('reach',tr('IK · Glieder','IK · Links'),n.reach,'',1);
  } else {
    html+=select('axes',tr('Achsen','Axes'),n.axes,{XYZ:'XYZ',XY:'XY',YZ:'YZ',XZ:'XZ',...axisOpts});
  }
  if(s.pose && !target && !s.simple) {
    html+='<p>'+tr('Lokale Drehung','Local rotation')+'</p>';
    for(const axis of allowed(n)) html+=field(axis,axis,n.angles[xyz.indexOf(axis)],'°');
    if(hinge) html+='<small>'+tr('Gestrichelt · Bereich<br>Durchgezogen · Stellung','Dashed · Range<br>Solid · Current angle')+'</small>';
  }
  if(!s.pose && !target) html+='<small>'+tr('Rechtsklick · Faden befestigen','Right-click · Attach thread')+'</small>';
  return html;
}
function hint(s,n) {
  if(s.busy) return tr('Blender berechnet …','Evaluating in Blender …');
  if(s.message) return s.message;
  const a=s.action;
  if(a?.type==='size') return tr('Griff Ø ','Grip Ø ')+a.size+' px · Enter / Esc';
  if(a?.type==='attach'||a?.type==='end') return (a.axis||'XZ')+' · '+tr('Klick auf Gelenk verbindet · Enter für freies Ende · Esc','Click joint to link · Enter for free end · Esc');
  if(s.pose) return s.simple?tr('Zielgriff ziehen · IK','Drag target · IK'):tr('Gelenk wählen · Winkel im Feld oder durch Ziehen ändern','Select joint · Enter angle or drag to rotate');
  if(s.tool) return kinds()[s.tool]+' · '+tr('Auf XZ platzieren · Esc','Place on XZ · Esc');
  if(n?.kind==='end') return tr('G · Ende bewegen · X / Y / Z','G · Move end · X / Y / Z');
  if(posed(s)) return tr('Für Aufbau zuerst Pose zurücksetzen.','Reset pose to edit the structure.');
  return tr('Griff setzen · S für Größe · Rechtsklick für Aktionen','Place grip · S for size · Right-click for actions');
}
export function drawPanel(s) {
  const n=find(s);
  const palette=['multi','hinge','target','root'].map(k=>btn(k,
    `<img draggable="false" alt="" src="img/rig/${k}.svg">${kinds()[k]}`,s.tool===k,posed(s))).join('');
  tray.innerHTML=`<strong>RIG STUDIO</strong>
    <div>${btn('build',tr('Aufbau','Setup'),!s.pose)}${btn('pose','Pose',s.pose)}</div>
    ${s.pose ? '<div>'+btn('simple',tr('Einfach','Simple'),s.simple)+btn('detail','Detail',!s.simple)+'</div>'
      : '<p>'+tr('Griffe','Grips')+'</p><div class="rig-tools">'+palette+'</div>'+
        '<p>'+tr('Ebene XZ','Plane XZ')+'</p>'+field('depth','Y',s.depth*1000,'mm')+btn('front',tr('Vorne','Front'))}
    <small>${tr('Nur Knochen · Mesh bleibt Vorlage','Bones only · Mesh stays a reference')}</small>
    ${posed(s)?btn('reset',tr('Pose zurücksetzen','Reset pose')):''}
    <div>${btn('undo','↶ Undo',false,!s.undo.length)}${btn('redo','↷ Redo',false,!s.redo.length)}</div>
    ${btn('save',tr('Rig speichern','Save rig'),dirty(s),!dirty(s))}
    ${btn('leave',tr('Fertig','Done'))}`;
  if(!s.failed && !s.bound&&!s.binding && s.nodes.length===3){
    tray.insertAdjacentHTML('beforeend',btn('bind',tr('Mesh binden','Bind mesh'),false,dirty(s)||posed(s)));
  }
  if(s.binding||s.bound){
    const rows=s.skin?.gaps||[],a=rows[s.spot],done=a&&a[3]<.001;
    const controls=rows.map(([u,v,d,g],i)=>btn('spot-'+i,(i+1)+' · '+g.toFixed(2)+' mm',i===s.spot)).join('');
    const hinge=s.nodes.find(n=>n.kind==='hinge'&&n.parent);
    const angle=hinge?.angles[xyz.indexOf(hinge.axis)]||0;
    tray.innerHTML='<strong>RIG  /  '+(s.bound?tr('Gebunden','Bound'):tr('Vorschau','Preview'))+'</strong>'+
      '<p>'+tr('Ellenbogen','Elbow')+' · '+angle.toFixed(1)+'°</p>'+
      (s.binding?'<small>'+tr('Gelenk ziehen. Offene Stelle anhand der Nummer wählen.','Drag the joint. Select an open pair by number.')+'</small>'+
      (rows.length?'<div>'+controls+'</div>':'')+
      (a?'<p>'+tr('Paar ','Pair ')+a[0]+' → '+a[1]+'<br>'+a[2].toFixed(2)+' → '+a[3].toFixed(2)+' mm</p>':'')+
      btn('heal',tr('Naht korrigieren','Correct seam'),false,!a||done)+
      (s.fixes.length?'<small>'+tr('Nur gewählte Stelle. Testpose fixiert.','Selected pair only. Test pose held.')+'</small>':'')+
      btn('save',tr('Übernehmen','Apply'),true,!s.skin)+btn('abort',tr('Abbrechen · Esc','Cancel · Esc')):
      '<small>'+tr('Native Gewichte erhalten','Native weights preserved')+'</small>'+btn('reset',tr('Pose zurücksetzen','Reset pose'))+btn('save',tr('Rig speichern','Save rig'),dirty(s),!dirty(s))+btn('leave',tr('Fertig','Done')));
  }
  props.hidden=!n||!!s.tool||(s.pose && s.simple && n.kind!=='target');
  props.innerHTML=props.hidden?'':settings(s,n);
  if((s.bound||s.binding)&&n) {
    props.hidden=!!s.fixes?.length||n.kind!=='hinge';
    props.innerHTML='<strong>'+tr('Ellenbogen','Elbow')+'</strong>'+field(n.axis,n.axis,n.angles[xyz.indexOf(n.axis)],'°');
  }
  note.textContent=s.message|| (s.fixes?.length?tr('Korrektur prüfen · Übernehmen oder Esc','Check correction · Apply or Esc'):hint(s,n));
  radial.hidden=!s.menu;
  if(s.menu) {
    radial.style.left=Math.max(94,Math.min(vp.clientWidth-94,s.menu[0]))+'px';
    radial.style.top=Math.max(94,Math.min(vp.clientHeight-94,s.menu[1]))+'px';
    radial.innerHTML=btn('attach',tr('Faden befestigen','Attach thread'))+
      '<b>'+kinds()[n.kind]+'</b>'+btn('size',tr('Größe · S','Size · S'));
  }
  for(const p of [props,tray,radial]) p.inert=s.busy;
}
