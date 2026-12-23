// SPDX-License-Identifier: AGPL-3.0-or-later
// Reuse the existing Sculpt part rows and switch/mark/merge handlers.
import { hooks } from '../core.js';
import { sm } from './mesh.js';
import { activeMask } from './mask-surface.js';
import { available, beginMask, changeMask, label, openMaskWheel } from './mask-ui.js';

const closed = new Set();
function element(tag,text='',cls='') {
  const node = document.createElement(tag);
  node.className=cls;
  node.dataset.noi18nText='';
  node.textContent=text;
  return node;
}
function button(text,run,title=text) {
  const b=element('button',text,'scchip');
  b.dataset.noi18nTitle='';
  b.title=title;
  b.disabled=!available() || !!sm.draft;
  b.onclick=run;
  return b;
}
function folder(parent=null) {
  const name=prompt(label('Ordnername','Folder name'));
  if (name?.trim()) changeMask('folder',{parent,name});
}

export function renderMaskTree(list,rows) {
  const data=sm.savedMasks;
  if (!data) { list.replaceChildren(...rows); return; }
  const out=document.createDocumentFragment();
  const dirs = Object.entries(data.folders);
  const header=element('div','','scMaskRow');
  header.append(button(label('+ Ordner','+ Folder'),()=>folder()));
  if (dirs.length) {
    const dest=element('select');
    dest.title=label('Aktives Teil verschieben','Move active part');
    dest.setAttribute('aria-label',dest.title);
    dest.disabled=!available() || !!sm.draft;
    dest.add(new Option(label('Ohne Ordner','No folder'),''));
    for (const [id,d] of dirs) {
      let path=d.name;
      for (let p=d.parent;p;p=data.folders[p].parent) path=data.folders[p].name+' / '+path;
      dest.add(new Option(path,id));
    }
    dest.value=data.parts[sm.obj]?.folder || '';
    dest.onchange=()=>{closed.delete(dest.value);changeMask('move',{folder:dest.value||null});};
    header.append(dest);
  }
  out.append(header);
  function branch(parent,depth) {
    const append=node=>{
      node.style.marginLeft=Math.min(depth,4)*10+'px';
      out.append(node);
    };
    for (const [id,d] of dirs) if (d.parent===parent) {
      const row=element('div','','scMaskRow');
      row.append(button((closed.has(id)?'▸ ':'▾ ')+d.name,()=>{
        if (closed.has(id)) closed.delete(id); else closed.add(id);
        renderMaskTree(list,rows);
      }),button('+',()=>folder(id),label('Unterordner','Subfolder')),
      button('…',()=>{
        const name=prompt(label('Umbenennen','Rename'),d.name);
        if (name?.trim()) changeMask('renameFolder',{id,name});
      },label('Umbenennen','Rename')),
      button('×',()=>{
        if (confirm(label('Ordner entfernen? Alle Teile bleiben erhalten.','Remove folder? All parts will be kept.'))) changeMask('removeFolder',{id});
      },label('Ordner entfernen','Remove folder')));
      append(row);
      if (!closed.has(id)) branch(id,depth+1);
    }
    for (const row of rows) {
      const obj=row.dataset.part;
      const part=data.parts[obj];
      if ((part?.folder || null)!==parent) continue;
      row.inert=!!sm.draft;
      const key=sm.catalog?.scope+':'+sm.catalog?.parts.find(p=>p.name===obj)?.uid;
      const fold=element('button',closed.has(key)?'▸':'▾','scpmore');
      fold.setAttribute('aria-expanded',String(!closed.has(key)));
      fold.onclick=e=>{
        e.stopPropagation();
        if(closed.has(key))closed.delete(key);else closed.add(key);
        hooks.refreshTree();
      };
      row.prepend(fold);
      append(row);
      if(closed.has(key))continue;
      hooks.strandRows?.(obj,append);
      if (obj!==sm.obj && !part?.masks.length) continue;
      const box=element('div','','scMasks');
      box.append(element('small',label('Masken','Masks')+(obj===sm.obj && sm.isolation?label(' · Isoliert',' · Isolated'):'')));
      for (const m of part?.masks || []) {
        if (obj!==sm.obj) {box.append(element('span',m.name));continue;}
        const r=element('div','','scMaskRow');
        const on=activeMask(sm)?.id===m.id;
        const b=button(m.name,on?openMaskWheel:()=>changeMask('activate',{id:m.id}));
        b.setAttribute('aria-pressed',String(on && sm.wheelMaskId === m.id));
        if (on) b.dataset.maskWheel='';
        r.append(b);
        if (!on && m.enabled) r.append(element('small',label('Schutz an','Protected')));
        if (on) r.append(button(m.enabled?label('Schutz an','Protected'):label('Schutz aus','Unprotected'),openMaskWheel,
          label('Maskenrad','Mask wheel')));
        r.append(button('×',()=>{
          if (confirm(label('Nur diese Maske löschen?','Delete only this mask?'))) changeMask('delete',{id:m.id});
        },label('Maske löschen','Delete mask')));
        box.append(r);
        hooks.groomRows?.(box,m);
      }
      if (obj===sm.obj) box.append(button(label('+ Maske hinzufügen','+ Add mask'),()=>beginMask()));
      append(box);
    }
  }
  branch(null,0);
  hooks.strandRows?.(null,node=>out.append(node));
  list.replaceChildren(out);
}
