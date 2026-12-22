import { joinObjects } from './object-join.js';
import { th } from './threads.js';
import { loadMasks } from '../masks/state.js';
import { strandDialog } from './strand-dialog.js';
import { placeWheel, closeWheel } from './brush-panel.js';
import { viewportMenu } from '../viewport-menu.js';
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the parts in Sculpt mode (like ZBrush SubTools): every mesh object of the step is a part; one is sculpted (the
// active one), the others stay as they are. Click a part in the list to sculpt it. Ctrl+click (list or model) marks
// parts, right click -> "Verschmelzen" fuses the marked ones into one closed shell (sculpt_parts.py).
import * as THREE from 'three';
import { $, api, hooks, isTyping, showError } from '../core.js';
import { camera, loadVersion, materials, renderer, root, vp } from '../scene.js';
import { loadStrandMeshes, changed, sculptable, sm, unload } from './mesh.js';
import { loadThreads } from './threads.js';
import { sc, sculptStatus } from './state.js';

import { displaySurface } from './opacity.js';
import { openMaskWheel } from './mask-ui.js';
import { renderMaskTree } from './mask-tree.js';
sc.marked = new Set();
/** more right click entries: functions (event) -> [{label, title, disabled, run}] (threadtool.js) */
export const menuExtras = [];
const list = $('sculptParts');
const menu = document.createElement('div');
menu.className = 'scmenu';
menu.hidden = true;
menu.setAttribute('role', 'menu');
vp.appendChild(menu);

const nameOf = (o) => o.userData?.name || o.name;
const markMat = materials.matcap.clone();
markMat.color.set(0xf5b041);

/** marked parts glow orange (the model's copies and the sculpt mesh) */
export function paintMarks() {
  root?.traverse((o) => {
    if (!o.isMesh) return;
    const on = sc.on && sc.marked.has(nameOf(o));
    if (on && o.material !== markMat) { o.userData.scOrig = o.material; o.material = markMat; }
    else if (!on && o.userData.scOrig) { o.material = o.userData.scOrig; delete o.userData.scOrig; }
  });
  if (sm.mesh) displaySurface(sm, sc.marked.has(sm.obj) ? markMat : sm.look.material);
}

export function renderParts() {
  const names = sculptable();
  for (const n of [...sc.marked]) if (!names.includes(n)) sc.marked.delete(n);
  // a row: dot, name, "Aktiv" on the part being sculpted, "···" for its menu (delete; merge when several are marked)
  renderMaskTree(list,names.map((n) => {
    const row = document.createElement('div');
    row.className = 'scpart';
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.dataset.part = n;
    row.setAttribute('aria-selected', String(sc.marked.has(n)));
    row.classList.toggle('active', n === sm.obj && !sm.freePlane && !sm.chosenStrand);
    row.title = n === sm.obj ? 'Wird gerade geformt' : 'Klick: dieses Teil formen · Strg+Klick: markieren';
    const dot = document.createElement('span');
    dot.className = 'scpdot';
    const name = document.createElement('span');
    name.className = 'scpname';
    name.textContent = n;
    name.dataset.noi18nText = '';
    row.append(dot, name);
    if (n === sm.obj && !sm.freePlane) {
      const act = document.createElement('span');
      act.className = 'scpactive';
      act.textContent = sc.strandMode?tr('Ziel','Target'):'Aktiv';
      row.append(act);
    }
    {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'scpmore';
      more.textContent = '···';
      more.setAttribute('aria-label', `Menü für ${n}`);
      more.addEventListener('click', (e) => { e.stopPropagation(); openRowMenu(more, n); });
      row.append(more);
    }
    return row;
  }));
  $('sculptMergeHint').textContent = sc.marked.size >= 2 ? `${sc.marked.size} markiert · Rechtsklick oder ···: zusammenführen`
    : sc.marked.size ? '1 markiert · Strg+Klick auf ein weiteres Teil' : '';
  const hint=$('sculptMergeHint');
  if(sc.marked.size>=2)hint.textContent=sc.marked.has(sm.obj)
    ? sc.marked.size+tr(' markiert · Ziel ist „',' marked · Target “')+sm.obj+tr('“','”')
    :tr('Das aktive Ziel ebenfalls markieren.','Mark the active target as well.');
  hint.hidden = !sc.marked.size;
  paintMarks();
}

export function toggleMark(name) {
  if (sc.marked.has(name)) sc.marked.delete(name); else sc.marked.add(name);
  renderParts();
}

/** the unsaved strokes of the active part, for a call that writes them first */
const pending = () => (sc.dirty && sm.mesh ? { changed: changed() } : {});

async function run(text, fn) {
  if (sc.busy || sm.draft) return;
  sc.busy = true;
  sc.onChange?.();
  sculptStatus(text);
  try {
    await fn();
  } catch (err) {
    sculptStatus(window.chiselLang!=='en' && err.message.startsWith('Resolve attached strands')
      ? 'Zuerst die gebundenen Stränge zusammenführen oder entfernen.' : err.message, true);
  } finally {
    sc.busy = false;
    sc.onChange?.();
    renderParts();
  }
}

/** sculpt another part: what was sculpted on this one is saved first */
export function switchTo(name) {
  if (sm.draft || sc.busy || (sc.strandMode && !hooks.leaveStrand())) return;
  if (name === sm.obj) return;
  if (sc.dirty) {
    sculptStatus(window.chiselLang==='en'?'Save or discard these strokes first.':'Striche zuerst speichern oder verwerfen.',true);
    return;
  }
  return run('Wechsle das Teil …', async () => {

    await sm.reload(name);
    sculptStatus('');
  });
}

/** a step with a new part came back: show it and sculpt that part */
export async function adopt(res, text) {
  loadVersion(res.version);
  await sm.reload(res.object);
  sculptStatus(text);
}

export function merge() {
  const names = [...sc.marked];
  if (names.length < 2) { sculptStatus('Erst mit Strg+Klick mindestens zwei Teile markieren.', true); return; }
  const active = names.includes(sm.obj) ? sm.obj : names[0];
  run('Verschmelze in Blender …', async () => {
    const body = { objects: names, active, ...(active === sm.obj ? pending() : {}) };
    if (sc.dirty && active !== sm.obj) {  // the active part is not in the merge: keep its strokes too
      const saved = await api('/api/sculpt/apply', { method: 'POST', body: JSON.stringify({ object: sm.obj, ...pending() }) });
      loadVersion(saved.version);
      if (saved.strandWarning) showError(saved.strandWarning);
    }
    const res = await api('/api/sculpt/merge', { method: 'POST', body: JSON.stringify(body) });
    sc.marked.clear();
    await adopt(res, `Verschmolzen: ${[res.object, ...res.merged].join(' + ')} → ${res.object}`);
  });
}

/** delete parts (a step of its own; their thread points go too). The part being sculpted: the next one takes over */
export function deleteParts(names) {
  names = [...new Set(names)].filter(Boolean);
  if (!names.length || sc.busy || sm.draft) return;
  const what = names.length === 1 ? `„${names[0]}“` : `${names.length} Teile (${names.join(', ')})`;
  if(!sm.catalog||!readyForStrand())return;
  const masks=names.flatMap(n=>sm.savedMasks?.parts[n]?.masks.map(m=>m.name)||[]);
  const warning=masks.length?tr(' · Masken: ',' · Masks: ')+masks.join(', '):'';
  if(!confirm(what+warning+tr(' löschen? Über Versionen wiederherstellbar.',' · Delete? Restore via Versions.')))return;
  run('Lösche in Blender …', async () => {
    const res = await api('/api/sculpt/delete', { method: 'POST', body: JSON.stringify({ objects:names,
      scope:sm.catalog.scope,version:sm.catalog.version,expected:Object.fromEntries(sm.catalog.parts.map(p=>[p.name,p.uid])) }) });
    for (const n of res.deleted) sc.marked.delete(n);
    loadVersion(res.version);
    await loadStrandMeshes();await loadMasks();loadThreads();
    if (res.deleted.includes(sm.obj)) {
      const next = sculptable().find((n) => !res.deleted.includes(n));
      if (next) await sm.reload(next);
      else unload();
    }
    sculptStatus(`Gelöscht: ${res.deleted.join(', ')}`);
  });
}

/** the "···" menu of a row in the drawer: this part, or the marked parts when it is one of them */
function objectActions(names) {
  const shared=sm.catalog?.parts.some(p=>names.includes(p.name)&&p.id);
  const active=names.includes(sm.obj);
  const join=menuButton({label:tr('Objekte verbinden …','Join Objects …'),
    title:active?tr('Netzinseln erhalten','Keep mesh islands'):tr('Aktives Ziel markieren','Mark the active target'),
    disabled:!active||sc.busy||!!sm.isolation||sc.strandMode||th.on||!!sm.draft||sc.ballMode,run:joinObjects});
  join.className='joinObjects';
  const fuse=menuButton({label:tr('Verschmelzen (Voxel)','Fuse (Voxel)'),
    title:shared?tr('Für gemeinsame Edit-Netze gesperrt','Unavailable for shared Edit meshes'):tr('Teile neu vernetzen','Remesh the parts'),
    disabled:shared||sc.busy,run:merge});
  return [join,fuse];
}
function openRowMenu(anchor, name) {
  const marked = sc.marked.has(name) && sc.marked.size >= 2 ? [...sc.marked] : null;
  const head = document.createElement('div');
  head.className = 'scmenu-head';
  head.toggleAttribute('data-noi18n-text', !marked);
  head.textContent = marked ? `${marked.length} Teile markiert` : name;
  const items = marked
    ? [...objectActions(marked),
      menuButton({ label: `${marked.length} Teile löschen …`, title: 'Aus Blender entfernen. Über die Versionen zurückholbar.', disabled: sc.busy, run: () => deleteParts(marked) })]
    : [menuButton({ label: `${name} löschen …`, title: 'Aus Blender entfernen. Über die Versionen zurückholbar.', disabled: sc.busy, run: () => deleteParts([name]) })];
  if(!marked)items.unshift(menuButton({label:tr('Umbenennen …','Rename …'),run:()=>renamePart(name)}));
  for (const b of items) if (b.textContent.includes('löschen')) b.classList.add('danger');
  menu.replaceChildren(head, ...items);
  const r = vp.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  menu.hidden = false;
  menu.style.left = Math.max(8,a.right-r.left-menu.offsetWidth)+'px';
  menu.style.top = Math.max(8, Math.min(r.height-menu.offsetHeight-8,a.bottom-r.top+6))+'px';
}

// ---- list
list.addEventListener('keydown', (e) => {
  const row = e.target.closest?.('[data-part]');
  if (row && e.target===row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); }
});
list.addEventListener('click', (e) => {
  const row = e.target.closest('[data-part]');
  if(!row && e.target===list){freeStroke();return;}
  if (!row) return;
  if (e.ctrlKey || e.metaKey) toggleMark(row.dataset.part);
  else switchTo(row.dataset.part);
});

// ---- model: Ctrl+click marks the part under the mouse (input.js leaves Ctrl+click to this)
const ray = new THREE.Raycaster();
function partAt(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const targets = [];
  if (sm.mesh?.visible) targets.push(sm.mesh);
  root?.traverse((o) => { if (o.isMesh && o.visible) targets.push(o); });
  const hit = ray.intersectObjects(targets, false)[0];
  return hit ? (hit.object === sm.mesh ? sm.obj : nameOf(hit.object)) : null;
}
vp.addEventListener('pointerdown', (e) => {
  if (!sc.on || !sm.mesh || sm.draft || e.button !== 0 || !(e.ctrlKey || e.metaKey) || e.target !== renderer.domElement) return;
  const name = partAt(e);
  if (!name) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  toggleMark(name);
}, true);

// ---- right click (without dragging the view): the parts menu
function menuButton({ label, title, disabled, run }) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.title = title || '';
  b.disabled = !!disabled;
  b.addEventListener('click', () => { menu.hidden = true; run(); });
  return b;
}
function openMenu(e, part = null) {
  const r = vp.getBoundingClientRect();
  const n = part&&!sc.marked.has(part)?0:sc.marked.size;
  const extra = (part ? [] : menuExtras.flatMap((f) => f(e) || [])).map(menuButton);
  const under = part || (e.target === renderer.domElement ? partAt(e) : null);
  if (under) {  // delete: the marked parts when the clicked one is among them, else just this one
    const doomed = !part && sc.marked.has(under) ? [...sc.marked] : [under];
    extra.push(menuButton({ label: doomed.length > 1 ? `Löschen (${doomed.length} Teile)` : `„${under}“ löschen`,
      title: 'Aus Blender entfernen (Taste Entf für markierte Teile). Über die Versionen zurückholbar.', disabled: sc.busy,
      run: () => deleteParts(doomed) }));
  }
  const item = document.createElement('button');
  item.type = 'button';
  item.textContent = n >= 2 ? `Verschmelzen (${n} Teile)` : 'Verschmelzen';
  item.disabled = n < 2 || sc.busy;
  item.title = n >= 2 ? 'Die markierten Teile zu einer geschlossenen Form verschmelzen' : 'Erst mit Strg+Klick mindestens zwei Teile markieren';
  item.addEventListener('click', () => { menu.hidden = true; merge(); });
  if(part)extra.unshift(menuButton({label:tr('Umbenennen …','Rename …'),run:()=>renamePart(part)}));
  menu.replaceChildren(...extra, ...(n>=2 ? objectActions([...sc.marked]) : [item]));
  if(!part) { placeWheel(menu,e); return; }
  menu.style.left = Math.min(e.clientX-r.left,r.width-210)+'px';
  menu.hidden = false;
  menu.style.top = Math.max(8, Math.min(r.height-menu.offsetHeight-8,e.clientY-r.top))+'px';
}
viewportMenu(()=>sc.on && sm.mesh && !sc.busy && !sm.draft && !sc.strandMode && !th.on && sm.obj,
  closePartsMenu,e=>{
    if(hooks.sculptStrokeActive?.())return;
    if (!sc.marked.size && openMaskWheel(e)) return;
    openMenu(e);
  });
list.addEventListener('contextmenu', (e) => {
  if (!sc.on) return;
  e.preventDefault();
  e.stopPropagation();
  const sid=e.target.closest('[data-strand]')?.dataset.strand;
  if(sid){strandMenu(e,sm.catalog.strands.find(s=>s.id===sid));return;}
  const row=e.target.closest('[data-part]');
  if(row && sc.marked.size>=2 && sc.marked.has(row.dataset.part)){
    openRowMenu(row.querySelector('.scpmore[aria-label]'),row.dataset.part);return;
  }
  openMenu(e,row?.dataset.part||null);
});
window.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !e.target.closest?.('.scQuick')) menu.hidden = true; }, true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !menu.hidden) { menu.hidden = true; e.preventDefault(); e.stopImmediatePropagation(); }
  // Entf: delete the marked parts (X stays the mirror switch while sculpting)
  if (e.key === 'Delete' && sc.on && sc.marked.size && !isTyping(e.target)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    deleteParts([...sc.marked]);
  }
}, true);

export function closePartsMenu() { closeWheel(); menu.hidden = true; }
menu.addEventListener('click',e=>{
  if(menu.hidden)closeWheel();
});
window.addEventListener('keydown',e=>{
  if(!sc.on || !sm.mesh || sc.busy || sc.ballMode || sc.strandMode || th.on || sm.draft ||
     !e.shiftKey || e.key!=='F10' || e.target!==renderer.domElement || hooks.sculptStrokeActive?.())return;
  e.preventDefault();e.stopImmediatePropagation();
  const r=vp.getBoundingClientRect();
  const event={clientX:r.left+r.width/2,clientY:r.top+r.height/2,target:renderer.domElement};
  if(sc.marked.size || !openMaskWheel(event))openMenu(event);
},true);

const tr = (de,en)=>window.chiselLang==='en'?en:de;
hooks.refreshTree=renderParts;
function readyForStrand(){
  if(sc.busy||sm.draft||th.on||sc.dirty||sm.isolation||hooks.sculptStrokeActive?.()||!hooks.dismissIdleBall()){
    sculptStatus(tr('Erst Werkzeug oder Isolation beenden.','Finish the tool or isolation first.'),true);
    return false;
  }
  return !sc.strandMode || hooks.leaveStrand();
}
async function selectCurve(s){
  if(s.missing){sculptStatus(tr('Ziel fehlt.','Missing target.'),true);return;}
  if(!readyForStrand())return;
  if(s.source && s.source!==sm.obj)await switchTo(s.source);
  if(!s.source||s.source===sm.obj) {
    sm.paintMask=false;
    await hooks.openStrand(s.id,s.free);
  }
}
function freeStroke(){
  if(!readyForStrand())return;
  sc.marked.clear();
  hooks.openStrand('new',true);
}
hooks.strandRows=(source,append)=>{
  for(const s of sm.catalog?.strands||[]){
    if(source!==s.source)continue;
    const row=document.createElement('div');
    row.className='scpart';
    row.dataset.strand=s.id;
    row.style.paddingLeft=source?'24px':'8px';
    const selected=sm.chosenStrand===s.id;
    row.classList.toggle('active',selected);
    const pick=document.createElement('button');
    pick.type='button';
    pick.className='strandPickRow';
    pick.innerHTML='<img src="img/sculpt/sc_strand.svg" width="18" height="18" alt=""><span class="scpname" data-noi18n-text></span><small></small>';
    pick.querySelector('span').textContent=s.name;
    pick.querySelector('small').textContent=selected?tr('Gewählt','Selected'):s.free?tr('Frei','Free'):s.missing?tr('Ziel fehlt','Missing target'):tr('Strang','Strand');
    pick.setAttribute('aria-pressed',String(selected));
    pick.disabled=!!s.missing;
    const more=document.createElement('button');
    more.type='button';
    more.className='scpmore';
    more.textContent='···';
    more.setAttribute('aria-label',tr('Menü für ','Menu for ')+s.name);
    more.setAttribute('aria-haspopup','menu');
    more.onclick=e=>{
      e.stopPropagation();
      const a=more.getBoundingClientRect();
      strandMenu({clientX:a.left,clientY:a.bottom+4},s);
      if (!e.detail) menu.querySelector('button:enabled')?.focus({preventScroll:true});
    };
    row.onclick=()=>selectCurve(s);
    row.append(pick,more);
    append(row);
  }
};
list.style.paddingBottom='38px';

function strandMenu(e,s){
  if(!s)return;
  const head=document.createElement('div');
  head.className='scmenu-head';
  head.textContent=s.name+'  ·  '+(s.source|| (s.free?tr('Frei','Free'):tr('Ziel fehlt','Missing target')));
  const btn=(label,action,disabled=false)=>{
    const b=menuButton({label,disabled:disabled||sc.busy,run:()=>{if(readyForStrand())strandDialog(s,action);}});
    b.dataset.command=action;
    return b;
  };
  const del=btn(tr('Strang löschen …','Delete strand …'),'delete');
  del.classList.add('danger');
  menu.replaceChildren(head,btn(tr('Teile zusammenführen …','Merge parts …'),'merge',s.missing),
    btn(tr('Umbenennen …','Rename …'),'rename'),del);
  const r=vp.getBoundingClientRect();
  menu.hidden=false;
  menu.style.left=Math.max(8,Math.min(e.clientX-r.left,r.width-menu.offsetWidth-10))+'px';
  menu.style.top=Math.max(8,Math.min(e.clientY-r.top,r.height-menu.offsetHeight-8))+'px';
}

function renamePart(object){
  if(!readyForStrand())return;
  const name=prompt(tr('Umbenennen','Rename'),object)?.trim();
  if(!name||name===object)return;
  run(tr('Umbenennen …','Renaming …'),async()=>{
    const {parts,scope,version}=sm.catalog;
    const uid=parts.find(p=>p.name===object)?.uid;
    const res=await api('/api/sculpt/catalog',{method:'POST',body:JSON.stringify({
      name,object,scope,version,uid,action:'renamePart'
    })});
    await loadStrandMeshes();
    await loadMasks();
    loadVersion(res.version);
    await sm.reload(sm.obj===object?res.object:sm.obj);
    sculptStatus('');
  });
}
