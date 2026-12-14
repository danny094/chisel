// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { mk, renderer, vp } from '../scene.js';
import { maskById } from './state.js';
import { screenOf } from './pick.js';
import { selectionFor } from './selection.js';
import { screw } from './screwpreset.js';
import { screwPlan } from './screwplan.js';
import { presetPreview } from './screwpreview.js';
import { commitPreset } from './presetcommit.js';

export function openScrew(preselected=false) {
  const m=maskById(mk.sel), sel=m && selectionFor(m);
  if (sel?.mode!=='f' || !sel.selected.size || mk.drag || mk.modal || mk.joinPending) return;
  const dialog=document.createElement('dialog'), t=window.chiselT;
  dialog.id='screwPanel';
  dialog.setAttribute('aria-label',t('Ersetzen …'));
  dialog.dataset.noi18n='';
  dialog.innerHTML=`
    <div class="preset-heading"><strong>Preset</strong><button id="presetToggle"></button></div>
    <section id="presetPicker">
      <div class="preset-heading"><b>${t('Befestigung')}</b><small>${t('Live-Vorschau')}</small></div>
      <button id="presetScrew" aria-pressed="false">
        <span class="preset-art"><img width="34" src="img/edit/preset_screw.svg" alt=""><i></i></span>
        <span><b>${t('Schraube')}</b><small>${t('Mit passender Öffnung')}</small></span>
        <img width="14" src="img/edit/preset_tick.svg" alt="">
      </button>
    </section>
    <section id="presetOptions" hidden>
      <div id="presetSizes"></div>
      <label class="preset-heading"><b>${t('Reihe')}</b><input type="checkbox" id="presetRow"></label>
      <div id="presetArray" hidden>
        <label class="preset-heading">${t('Flächenachse')}<select id="presetAxis"><option>U</option><option>V</option></select></label>
      </div>
      <p id="presetStatus" role="status"></p>
    </section>
    <div class="preset-heading"><button id="presetCancel"></button><button id="presetApply" hidden>${t('Anwenden')}</button></div>`;
  const el=id=>dialog.querySelector('#preset'+id);
  const preview=presetPreview(m);
  let active=false, busy=false, plan=null;
  const options={axis:'U',row:false};
  function fields(container,specs) {
    for (const [id,name,value,min,max,step] of specs) {
      options[id]=value;
      const wrap=document.createElement('div');
      wrap.className='preset-measure';
      const unit=id==='count'?'':' mm';
      wrap.innerHTML=`<label for="ps-${id}">${t(name)}</label>
        <input type="number" id="ps-${id}"><small>${unit}</small>
        <input type="range" aria-label="${t(name)}">`;
      const inputs=[...wrap.querySelectorAll('input')];
      for (const input of inputs) {
        Object.assign(input,{value,min,max,step});
        input.oninput=()=>{
          options[id]=input.validity.valid && input.value ? input.valueAsNumber : NaN;
          if (Number.isFinite(options[id])) for (const other of inputs) if (other!==input) other.value=input.value;
          refresh();
        };
      }
      container.append(wrap);
    }
  }
  fields(el('Sizes'),screw.dimensions);
  fields(el('Array'),screw.array);
  const position=()=>{
    const r=vp.getBoundingClientRect();
    const pts=[...sel.selected].flatMap(i=>m.faces[i]);
    const x=screenOf(pts.reduce((a,i)=>a.add(m.v[i]),m.v[0].clone().set(0,0,0)).multiplyScalar(1/pts.length))[0];
    const left=x>r.right-356 && x>r.left+r.width/2;
    dialog.style.left=left?Math.max(10,r.left+14)+'px':'auto';
    dialog.style.right=left?'auto':Math.max(10,innerWidth-r.right+14)+'px';
    dialog.style.top=Math.max(12,Math.min(innerHeight-510,r.top+66))+'px';
  };
  function refresh() {
    el('Array').hidden=!options.row;
    const note=el('Status');
    plan=null;
    try {
      if (maskById(mk.sel)!==m || selectionFor(m)!==sel) throw new Error('Auswahl hat sich geändert.');
      const draft=screwPlan(m,sel,options);
      preview.draw(draft);
      plan=draft;
      note.textContent=t('Vorschau')+' · '+plan.parts.length+' × '+t('Schraube')+' — '+t('Erst Anwenden ändert das Ausgangsnetz.');
    } catch (err) {
      preview.draw(null);
      note.textContent=t(err.message);
    }
    note.classList.toggle('invalid',!plan);
    el('Apply').disabled=!plan;
  }
  function stop() {
    if (busy) return;
    preview.close();
    window.removeEventListener('resize',position);
    renderer.domElement.removeEventListener('webglcontextlost',stop);
    dialog.close();
    dialog.remove();
  }
  el('Toggle').textContent=t('Auswählen')+' ▾';
  el('Toggle').onclick=()=>{el('Picker').hidden=!el('Picker').hidden;};
  el('Cancel').textContent=t('Abbrechen');
  el('Cancel').onclick=stop;
  function selectScrew() {
    active=true;
    el('Toggle').textContent=t('Schraube')+' ▾';
    el('Cancel').textContent=t('Entfernen');
    el('Screw').setAttribute('aria-pressed','true');
    el('Options').hidden=el('Apply').hidden=false;
    refresh();
  }
  el('Screw').onclick=selectScrew;
  el('Row').onchange=e=>{options.row=e.target.checked; refresh();};
  el('Axis').onchange=e=>{options.axis=e.target.value; refresh();};
  el('Apply').onclick=async()=>{
    if (!active || busy || !plan) return;
    busy=true;
    dialog.inert=true;
    dialog.setAttribute('aria-busy','true');
    try { await commitPreset(m,plan); }
    finally { busy=false; stop(); }
  };
  dialog.onkeydown=e=>{e.stopPropagation();if (e.key==='Escape') {e.preventDefault();stop();}};
  dialog.oncancel=e=>{e.preventDefault();stop();};
  renderer.domElement.addEventListener('webglcontextlost',stop);
  window.addEventListener('resize',position);
  document.body.append(dialog);
  position();
  dialog.showModal();
  if (preselected===true) selectScrew();
}
