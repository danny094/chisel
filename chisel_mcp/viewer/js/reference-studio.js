// SPDX-License-Identifier: AGPL-3.0-or-later
import { $, api, hooks, ui } from './core.js';
import { mk, toThree } from './scene.js';
import { snapView } from './gizmo.js';
import { refresh } from './state.js';
import { axes, complete, horizontal } from './reference-calibration.js';
import { pictureUrl, previewSettings } from './reference-background.js';
import { paintBoard } from './reference-board.js';

const panel = $('refStudio'), board = $('refBoard');
const triggers = [$('editReferences'), $('sculptReferences')];
const views = Object.keys(axes);
let draft, owner, scope, step, pages, page, busy, message, uploads;
const ref = key => ui.state.references.find(r => r.id === draft.slots[key]?.id);
const src = key => uploads[key]?.url || (ref(key) && pictureUrl(ref(key)));
const active = () => views.filter(k => draft.slots[k]);
const label = key => '<span>'+axes[key].name+'</span> · '+axes[key].sign;
const warn = text => { message.textContent = text; };
const inStudio = () => document.body.matches('.edit-studio,.sculpt-studio');

function close() {
  for (const file of Object.values(uploads || {})) URL.revokeObjectURL(file.url);
  panel.inert = board.inert = false;
  panel.hidden = board.hidden = true;
  panel.replaceChildren();
  board.replaceChildren();
  for (const btn of triggers) btn.setAttribute('aria-expanded','false');
  previewSettings(null);
  draft = null;
  uploads = {};
  busy = false;
}
hooks.closeReferences = close;
function open(button) {
  if (busy || mk.modal || mk.drag || !ui.state) return;
  if (draft) { close(); return; }
  if (!$('editParts').hidden) $('editPartsToggle').click();
  if (!$('sculptDrawer').hidden) $('sculptPartsBtn').click();
  owner = button;
  scope = ui.state.reference_scope;
  draft = structuredClone({slots:{},revision:0,height:null,width:null,...ui.state.reference_layout});
  uploads = {};
  step = active().length ? 'settings' : 'assign';
  owner.setAttribute('aria-expanded','true');
  panel.hidden = false;
  render();
}
for (const btn of triggers) btn.addEventListener('click', () => open(btn));
for (const id of ['editPartsToggle','editDisplayToggle','sculptPartsBtn']) {
  $(id).addEventListener('click', () => { if (draft && !busy) close(); });
}
new MutationObserver(() => {
  if (draft && (!inStudio() || owner.parentNode.hidden)) close();
}).observe(document.body,{attributes:true,attributeFilter:['class']});
window.addEventListener('keydown', e => {
  if (!draft) return;
  if (e.key === 'Escape' && !mk.modal && !mk.drag) {
    e.stopImmediatePropagation(); e.preventDefault();
    if (!busy) close();
  } else if (!board.hidden || panel.contains(e.target) && e.target.matches('input,select')) {
    e.stopImmediatePropagation();
  }
},true);

function slot(key, id, file) {
  if (draft.slots[key]?.locked) return;
  if (uploads[key]) URL.revokeObjectURL(uploads[key].url);
  delete uploads[key];
  if (id || file) {
    if (file) uploads[key] = {file,url:URL.createObjectURL(file)};
    draft.slots[key] = {id,visible:true,opacity:.36,locked:false,a:null,b:null};
  } else delete draft.slots[key];
  step = 'assign';
  render();
}
function assign(key, container) {
  const s = draft.slots[key];
  const row = document.createElement('div');
  row.className = 'ref-tile';
  row.dataset.slot = key;
  row.innerHTML = '<div class="ref-line"><b>'+label(key)+'</b><span class="ref-file" data-noi18n></span></div>';
  if (s) row.querySelector('.ref-file').textContent = uploads[key]?.file.name || ref(key)?.comment || s.id;
  if (s?.locked) {
    row.append('Gesperrt');
  } else {
    const line = document.createElement('div');
    line.className = 'ref-line';
    line.innerHTML = '<button type="button">+ Bild …</button><input type="file" accept="image/png,image/jpeg,image/webp" hidden>';
    const input = line.querySelector('input');
    line.firstChild.onclick = () => input.click();
    input.onchange = () => {
      const file = input.files[0];
      if (!file || !panel.contains(input)) return;
      if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size>12*1024*1024) {
        warn('PNG, JPEG oder WebP bis 12 MB wählen.'); return;
      }
      slot(key,'',file);
    };
    if (ui.state.references.length) {
      const select = document.createElement('select');
      select.setAttribute('aria-label','Projektbild');
      select.add(new Option('Projektbild …',''));
      for (const r of ui.state.references) {
        const opt = new Option(r.comment,r.id);
        opt.dataset.noi18n = '';
        select.add(opt);
      }
      select.value = s?.id || '';
      select.onchange = () => { if (select.value) slot(key,select.value); };
      line.append(select);
    }
    if (s) {
      const clear = document.createElement('button');
      clear.textContent = '×';
      clear.title = 'Zuordnung entfernen, Bild behalten';
      clear.onclick = () => slot(key);
      line.append(clear);
    }
    row.append(line);
  }
  container.append(row);
}

function settings(key, content) {
  const s = draft.slots[key], tile = document.createElement('div');
  tile.className = 'ref-tile';
  tile.dataset.slot = key;
  tile.innerHTML = '<div class="ref-line"><img><div><b data-noi18n></b><button type="button">'+label(key)+'</button></div></div>'+
    '<div class="ref-line"><label><input type="checkbox"> Sichtbar</label><label><input type="checkbox"> Gesperrt</label></div>'+
    '<label>Deckkraft <output></output><input type="range" min="0" max="100"></label>';
  tile.querySelector('img').src = src(key);
  tile.querySelector('b').textContent = uploads[key]?.file.name || ref(key)?.comment || s.id;
  const button = tile.querySelector('button');
  button.title = 'Zur Achsenansicht wechseln';
  button.onclick = () => snapView(toThree(axes[key].normal));
  const [visible,lock,slider] = tile.querySelectorAll('input');
  visible.checked = s.visible;
  visible.onchange = () => { s.visible = visible.checked; };
  lock.checked = s.locked;
  lock.onchange = () => { s.locked = lock.checked; };
  slider.value = Math.round(s.opacity*100);
  slider.oninput = () => {
    s.opacity = slider.value/100;
    tile.querySelector('output').textContent = slider.value+' %';
  };
  tile.querySelector("output").textContent = slider.value+" %";
  content.append(tile);
}

function calibration(content) {
  const flat = horizontal(pages[page][0]), prop = flat ? 'width' : 'height';
  content.innerHTML = '<h3>'+(flat?'Oben und unten · Breite':'Aufrechte Ansichten · Höhe')+'</h3>'+
    '<p class="first">'+(flat?'1 · Linker Breitenpunkt':'1 · Boden am Ursprung')+'</p>'+
    '<p class="second">'+(flat?'2 · Rechter Breitenpunkt':'2 · Oberkante')+'</p>'+
    '<label class="ref-size"><span>'+(flat?'Gemeinsame Breite':'Gesamthöhe · optional')+'</span> <input type="number" step="any" min="0.001" max="100000000"> mm</label>'+
    '<p>'+(flat?'Bild oben bei +Z nach +Y, bei −Z nach −Y.':'Ohne Maß entspricht die Höhe einer Szeneneinheit.')+'</p>'+
    '<p>Das Seitenverhältnis bleibt erhalten.</p>';
  const field = content.querySelector('input');
  field.value = draft[prop] ?? '';
  field.required = flat;
  field.disabled = active().some(k => horizontal(k) === flat && draft.slots[k].locked);
  if (field.disabled) content.append('Zum Ändern des Maßes alle zugehörigen Bilder entsperren.');
  field.oninput = () => { draft[prop] = field.value === '' ? null : field.valueAsNumber; };
}
function advance() {
  if (step === 'assign' && active().length) {
    pages = [];
    for (const flat of [false,true]) {
      const keys = active().filter(k => horizontal(k) === flat && !draft.slots[k].locked);
      while (keys.length) pages.push(keys.splice(0,2));
    }
    if (pages.length) { page = 0; step = 'align'; render(); return; }
  }
  if (step === 'align') {
    if (pages[page].some(k => !complete(k,draft.slots[k]))) {
      warn('Beide Punkte pro Bild in der richtigen Reihenfolge setzen.'); return;
    }
    if (!panel.querySelector('.ref-size input').reportValidity()) return;
    if (page+1 < pages.length) { page++; render(); return; }
  }
  save();
}
const read = file => new Promise((resolve,reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});
async function save() {
  const current = draft, project = scope;
  busy = true;
  panel.inert = board.inert = true;
  warn('Speichert …');
  try {
    const files = {};
    for (const [view,{file}] of Object.entries(uploads)) {
      files[view] = {name:file.name,data:await read(file)};
    }
    if (draft !== current) return;
    const layout = await api('/api/references/layout',{method:'POST',
      body:JSON.stringify({scope:project,layout:current,revision:current.revision,uploads:files})});
    if (draft !== current || ui.state.reference_scope !== project) return;
    ui.state.reference_layout = layout;
    close();
    await refresh();
  } catch (error) {
    if (draft === current) warn(error.message);
    else if (!draft) console.warn('Reference refresh failed', error.message);
  } finally {
    if (!draft || draft === current) { panel.inert = board.inert = false; busy = false; }
  }
}
function render() {
  const setup = step === 'assign', align = step === 'align';
  panel.innerHTML = '<h2>Referenzen</h2><p>In diesem Projekt · Edit und Sculpt</p><div class="ref-body"></div>'+
    '<p role="alert"></p><footer><button id="refCancel">Abbrechen</button><button id="refBack">Zurück</button><button id="refApply"></button></footer>';
  const body = panel.querySelector('.ref-body');
  message = panel.querySelector('[role=alert]');
  if (setup) {
    for (const key of ['front','side']) assign(key,body);
    const more = document.createElement('details');
    more.open = active().some(k => k !== 'front' && k !== 'side');
    more.innerHTML = '<summary>Ansicht hinzufügen</summary><p>Hinten wie vorne ausrichten. Oben und unten über die Breite abgleichen.</p>';
    for (const k of ['back','top','bottom']) assign(k,more);
    body.append(more);
    body.insertAdjacentHTML('beforeend','<p>Nur orthografische Bilder sind maßhaltig. Perspektive lässt sich so nicht kalibrieren.</p>');
  } else if (align) calibration(body);
  else {
    for (const k of active()) settings(k,body);
    body.insertAdjacentHTML('beforeend','<p>Nur in der passenden Achsenansicht sichtbar. Sperren schützt die Ausrichtung.</p><button id="refAssign">Bilder und Ausrichtung ändern</button>');
    $('refAssign').onclick = () => { step = 'assign'; render(); };
  }
  previewSettings(!setup && !align ? draft : null);
  paintBoard(board,draft,align ? pages[page] : setup ? active() : [],src,align,() => warn(''));
  $('refCancel').onclick = close;
  $('refBack').hidden = !align;
  $('refBack').onclick = () => { if (page) page--; else step='assign'; render(); };
  const apply = $('refApply');
  apply.textContent = setup && active().length ? 'Bilder ausrichten' : align ?
    (page+1 < pages.length ? 'Weiter' : 'Ausrichtung übernehmen') : 'Übernehmen';
  apply.disabled = setup && !active().length && !Object.keys(ui.state.reference_layout?.slots || {}).length;
  apply.onclick = advance;
  panel.scrollTop = 0;
}
