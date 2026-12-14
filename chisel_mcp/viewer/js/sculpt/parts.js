// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the parts in Sculpt mode (like ZBrush SubTools): every mesh object of the step is a part; one is sculpted (the
// active one), the others stay as they are. Click a part in the list to sculpt it. Ctrl+click (list or model) marks
// parts, right click -> "Verschmelzen" fuses the marked ones into one closed shell (sculpt_parts.py).
import * as THREE from 'three';
import { $, api, isTyping, showError } from '../core.js';
import { camera, loadVersion, materials, renderer, root, vp } from '../scene.js';
import { changed, sculptable, sm, unload } from './mesh.js';
import { loadThreads } from './threads.js';
import { sc, sculptStatus } from './state.js';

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
  if (sm.mesh) sm.mesh.material = sc.marked.has(sm.obj) ? markMat : materials.matcap;
}

export function renderParts() {
  const names = sculptable();
  for (const n of [...sc.marked]) if (!names.includes(n)) sc.marked.delete(n);
  // a row: dot, name, "Aktiv" on the part being sculpted, "···" for its menu (delete; merge when several are marked)
  list.replaceChildren(...names.map((n) => {
    const row = document.createElement('div');
    row.className = 'scpart';
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.dataset.part = n;
    row.setAttribute('aria-selected', String(sc.marked.has(n)));
    row.classList.toggle('active', n === sm.obj);
    row.title = n === sm.obj ? 'Wird gerade geformt' : 'Klick: dieses Teil formen · Strg+Klick: markieren';
    const dot = document.createElement('span');
    dot.className = 'scpdot';
    const name = document.createElement('span');
    name.className = 'scpname';
    name.textContent = n;
    name.dataset.noi18nText = '';
    row.append(dot, name);
    if (n === sm.obj) {
      const act = document.createElement('span');
      act.className = 'scpactive';
      act.textContent = 'Aktiv';
      row.append(act);
    }
    if (n !== sm.obj || sc.marked.size) {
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
  $('sculptMergeHint').hidden = !sc.marked.size;
  paintMarks();
}

export function toggleMark(name) {
  if (sc.marked.has(name)) sc.marked.delete(name); else sc.marked.add(name);
  renderParts();
}

/** the unsaved strokes of the active part, for a call that writes them first */
const pending = () => (sc.dirty && sm.mesh ? { changed: changed() } : {});

async function run(text, fn) {
  if (sc.busy) return;
  sc.busy = true;
  sc.onChange?.();
  sculptStatus(text);
  try {
    await fn();
  } catch (err) {
    sculptStatus(err.message, true);
  } finally {
    sc.busy = false;
    sc.onChange?.();
    renderParts();
  }
}

/** sculpt another part: what was sculpted on this one is saved first */
export function switchTo(name) {
  if (sc.strandMode) return;
  if (name === sm.obj) return;
  run('Wechsle das Teil …', async () => {
    if (sc.dirty) {
      const res = await api('/api/sculpt/apply', { method: 'POST', body: JSON.stringify({ object: sm.obj, ...pending() }) });
      loadVersion(res.version);
      if (res.strandWarning) showError(res.strandWarning);
    }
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
  if (!names.length || sc.busy) return;
  const what = names.length === 1 ? `„${names[0]}“` : `${names.length} Teile (${names.join(', ')})`;
  if (!confirm(`${what} löschen? Über die Versionen lässt es sich zurückholen.`)) return;
  run('Lösche in Blender …', async () => {
    const res = await api('/api/sculpt/delete', { method: 'POST', body: JSON.stringify({ objects: names }) });
    for (const n of res.deleted) sc.marked.delete(n);
    loadVersion(res.version);
    loadThreads();
    if (res.deleted.includes(sm.obj)) {
      const next = sculptable().find((n) => !res.deleted.includes(n));
      if (next) await sm.reload(next);
      else unload();
    }
    sculptStatus(`Gelöscht: ${res.deleted.join(', ')}`);
  });
}

/** the "···" menu of a row in the drawer: this part, or the marked parts when it is one of them */
function openRowMenu(anchor, name) {
  const marked = sc.marked.has(name) && sc.marked.size >= 2 ? [...sc.marked] : null;
  const head = document.createElement('div');
  head.className = 'scmenu-head';
  head.toggleAttribute('data-noi18n-text', !marked);
  head.textContent = marked ? `${marked.length} Teile markiert` : name;
  const items = marked
    ? [menuButton({ label: 'Teile zusammenführen', title: 'Die markierten Teile zu einer geschlossenen Form verschmelzen', disabled: sc.busy, run: merge }),
      menuButton({ label: `${marked.length} Teile löschen …`, title: 'Aus Blender entfernen. Über die Versionen zurückholbar.', disabled: sc.busy, run: () => deleteParts(marked) })]
    : [menuButton({ label: `${name} löschen …`, title: 'Aus Blender entfernen. Über die Versionen zurückholbar.', disabled: sc.busy, run: () => deleteParts([name]) })];
  for (const b of items) if (b.textContent.includes('löschen')) b.classList.add('danger');
  menu.replaceChildren(head, ...items);
  const r = vp.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, a.right - r.left - 168)}px`;
  menu.style.top = `${a.bottom - r.top + 6}px`;
  menu.hidden = false;
}

// ---- list
list.addEventListener('keydown', (e) => {
  const row = e.target.closest?.('[data-part]');
  if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); }
});
list.addEventListener('click', (e) => {
  const row = e.target.closest('[data-part]');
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
  if (sm.mesh) targets.push(sm.mesh);
  root?.traverse((o) => { if (o.isMesh && o.visible) targets.push(o); });
  const hit = ray.intersectObjects(targets, false)[0];
  return hit ? (hit.object === sm.mesh ? sm.obj : nameOf(hit.object)) : null;
}
vp.addEventListener('pointerdown', (e) => {
  if (!sc.on || !sm.mesh || e.button !== 0 || !(e.ctrlKey || e.metaKey) || e.target !== renderer.domElement) return;
  const name = partAt(e);
  if (!name) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  toggleMark(name);
}, true);

// ---- right click (without dragging the view): the parts menu
let rightDown = null;
vp.addEventListener('pointerdown', (e) => { if (e.button === 2) rightDown = [e.clientX, e.clientY]; }, true);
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
  const n = sc.marked.size;
  const extra = (part ? [] : menuExtras.flatMap((f) => f(e) || [])).map(menuButton);
  const under = part || (e.target === renderer.domElement ? partAt(e) : null);
  if (under) {  // delete: the marked parts when the clicked one is among them, else just this one
    const doomed = sc.marked.has(under) ? [...sc.marked] : [under];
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
  menu.replaceChildren(...extra, item);
  menu.style.left = `${e.clientX - r.left}px`;
  menu.style.top = `${e.clientY - r.top}px`;
  menu.hidden = false;
}
vp.addEventListener('contextmenu', (e) => {
  if (!sc.on || !sm.mesh) return;
  const moved = rightDown && Math.hypot(e.clientX - rightDown[0], e.clientY - rightDown[1]) > 4;
  rightDown = null;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (!moved) openMenu(e);
}, true);
list.addEventListener('contextmenu', (e) => {
  if (!sc.on) return;
  e.preventDefault();
  e.stopPropagation();
  openMenu(e, e.target.closest('[data-part]')?.dataset.part || null);
});
window.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true; }, true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') menu.hidden = true;
  // Entf: delete the marked parts (X stays the mirror switch while sculpting)
  if (e.key === 'Delete' && sc.on && sc.marked.size && !isTyping(e.target)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    deleteParts([...sc.marked]);
  }
}, true);

export function closePartsMenu() { menu.hidden = true; }
