// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { createPartRow, createMenuButton } from '../chisel_mcp/viewer/js/sculpt/parts-row.js';

// A narrow DOM double; selection and commands belong to the calling module.
class Node {
  constructor(tag) {
    this.tag=tag; this.dataset={}; this.attributes={}; this.children=[]; this.listeners={};
    this.classes=new Set(); this.classList={toggle:(c,on)=>on?this.classes.add(c):this.classes.delete(c)};
  }
  append(...children){this.children.push(...children)}
  setAttribute(k,v){this.attributes[k]=String(v)}
  addEventListener(k,v){this.listeners[k]=v}
}
globalThis.document={createElement:tag=>new Node(tag)};
let opened=[], halted=0;
const inputs={marked:new Set(['A']),activeObject:'A',freePlane:false,chosenStrand:null,
              strandMode:false,tr:(_de,en)=>en,openRowMenu:(anchor,name)=>opened.push([anchor,name])};
const base=createPartRow('A',inputs);
assert.equal(base.className,'scpart'); assert.equal(base.tabIndex,0);
assert.equal(base.attributes.role,'button'); assert.equal(base.attributes['aria-selected'],'true');
assert.equal(base.dataset.part,'A'); assert.ok(base.classes.has('active'));
assert.equal(base.children[1].textContent,'A'); assert.equal(base.children[1].dataset.noi18nText,'');
assert.equal(base.children[2].textContent,'Aktiv');
const more=base.children.at(-1); assert.equal(more.type,'button'); assert.equal(more.attributes['aria-label'],'Menü für A');
more.listeners.click({stopPropagation:()=>halted++}); assert.equal(halted,1); assert.deepEqual(opened,[[more,'A']]);
const inactive=createPartRow('B',inputs); assert.equal(inactive.attributes['aria-selected'],'false'); assert.equal(inactive.classes.has('active'),false); assert.equal(inactive.children.length,3);
const free=createPartRow('A',{...inputs,freePlane:true}); assert.equal(free.classes.has('active'),false); assert.equal(free.children.length,3);
const strand=createPartRow('A',{...inputs,strandMode:true,chosenStrand:'str1'}); assert.equal(strand.classes.has('active'),false); assert.equal(strand.children[2].textContent,'Target');
assert.equal(inputs.marked.size,1);
let calls=0; const menu={hidden:false};
const button=createMenuButton(menu,{label:'Merge',title:'Title',run:()=>{assert.equal(menu.hidden,true);calls++}});
assert.equal(button.textContent,'Merge'); assert.equal(button.title,'Title'); assert.equal(button.disabled,false);
button.listeners.click(); assert.equal(calls,1);
const disabled=createMenuButton(menu,{label:'Delete',disabled:true,run:()=>calls++}); assert.equal(disabled.disabled,true); assert.equal(disabled.title,'');
console.log('PASS Parts row: identity, accessibility, active/marked/free/strand, event forwarding and menu hiding');
