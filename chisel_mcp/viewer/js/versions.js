// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Version outliner (right column): one row per step, milestones with a thumbnail, their steps indented below.
// A row whose step added objects carries an eye (hide those objects in the viewer) and a bin (delete them from
// the current state as a new step). Rows whose objects are all hidden or deleted fold away into "n hidden".
import { $, api, hooks, showError, ui, withToken } from './core.js';
import { setMode } from './mode.js';
import { loadVersion } from './scene.js';
import { EYE, EYE_OFF } from './paint.js';

export const BIN = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
const CHEV = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

// ------------------------------------------------------------- state
export function versionById(id) { return (ui.state?.versions || []).find((v) => v.id === id); }

export const MILESTONE_TOOLS = ['build', 'asset_generate', 'version_checkpoint', 'project_new', 'file_import'];
export const expanded = new Set();
export const isMilestone = (v) => (v.kind ? v.kind === 'milestone' : (v.author === 'user' || !v.tool || MILESTONE_TOOLS.includes(v.tool)));
const view = { all: false, showHidden: false };
try { view.all = localStorage.getItem('chisel-steps') === 'all'; } catch { /* storage blocked */ }

export function versionGroups(versions) {
  // chronological: each milestone owns the steps that follow it
  const groups = [];
  for (const v of versions) {
    if (isMilestone(v) || !groups.length) groups.push({ head: v, steps: [] });
    else groups[groups.length - 1].steps.push(v);
  }
  return groups;
}

// objects a step added that still exist in the current state (unknown for steps saved before 0.40.0)
function rowObjects(v) {
  const added = v.added || [];
  const active = versionById(ui.state?.active);
  const live = active?.objects ? added.filter((n) => active.objects.includes(n)) : added;
  const hidden = new Set(ui.state?.hidden || []);
  const deleted = added.length > 0 && live.length === 0;
  const off = added.length > 0 && (deleted || live.every((n) => hidden.has(n)));
  return { added, live, deleted, off };
}

function canDelete() {
  return !!ui.state && !ui.state.locked && (ui.state.mode === 'gui' || ui.state.mode === 'headless');
}

// ------------------------------------------------------------- render
export function renderVersions() {
  const box = $('versions');
  const versions = ui.state?.versions || [];
  const groups = versionGroups(versions);
  $('verCount').textContent = versions.length ? `${groups.length} Meilensteine · ${versions.length} Checkpoints` : '';
  for (const b of $('verView').querySelectorAll('button')) b.setAttribute('aria-pressed', String((b.dataset.view === 'all') === view.all));
  box.innerHTML = '';
  if (!versions.length) {
    box.innerHTML = '<p class="muted vempty">Noch keine Checkpoints.</p>';
    $('verFoot').hidden = true;
    return;
  }
  const index = new Map(versions.map((v, i) => [v.id, i]));
  let hiddenRows = 0;
  for (const g of [...groups].reverse()) {
    if (g.steps.some((s) => s.id === ui.viewing)) expanded.add(g.head.id);
    const open = view.all || expanded.has(g.head.id);
    const headOff = rowObjects(g.head).off;
    const list = [...(open ? [...g.steps].reverse().map((v) => ({ v, step: true })) : []), { v: g.head, step: false }];  // newest first
    for (const { v, step } of list) {
      const off = rowObjects(v).off || (step && headOff);
      if (off) hiddenRows++;
      if (off && !view.showHidden && v.id !== ui.viewing) continue;
      box.append(versionRow(v, step, step ? null : g, versions[index.get(v.id) - 1], off));
    }
  }
  const foot = $('verFoot');
  foot.hidden = !hiddenRows;
  $('verHiddenText').textContent = `${hiddenRows} ausgeblendet`;
  $('verShowHidden').textContent = view.showHidden ? 'Verbergen' : 'Anzeigen';
}

function versionRow(v, step, group, previous, off) {
  const { added, live, deleted } = rowObjects(v);
  const b = document.createElement('div');
  b.className = 'vrow' + (step ? ' step' : '') + (off ? ' off' : '') + (v.id === ui.viewing ? ' sel' : '');
  b.setAttribute('role', 'button');
  b.tabIndex = 0;
  b.setAttribute('aria-pressed', String(v.id === ui.viewing));
  b.setAttribute('aria-label', `${v.id}: ${v.label}`);

  const chev = document.createElement('span');
  chev.className = 'vchev';
  if (group && group.steps.length && !view.all) {
    const t = document.createElement('button');
    t.type = 'button';
    const open = expanded.has(v.id);
    t.setAttribute('aria-expanded', String(open));
    t.setAttribute('aria-label', open ? `${group.steps.length} Schritte zuklappen` : `${group.steps.length} Schritte aufklappen`);
    t.title = `${group.steps.length} Schritte`;
    t.innerHTML = CHEV;
    t.addEventListener('click', (e) => {
      e.stopPropagation();
      if (open) expanded.delete(v.id); else expanded.add(v.id);
      renderVersions();
    });
    chev.append(t);
  } else if (step) {
    chev.classList.add('guide');
  }

  const thumb = document.createElement('span');
  thumb.className = 'vthumb';
  if (!step) thumb.style.backgroundImage = `url("${withToken(`/api/versions/${v.id}/thumb.png`)}")`;

  const text = document.createElement('span');
  text.className = 'vtext';
  const top = document.createElement('span');
  top.className = 'vtop';
  const idEl = document.createElement('span');
  idEl.className = 'mono vid';
  idEl.textContent = v.id;
  if (v.id === ui.state.active) {
    const dot = document.createElement('span');
    dot.className = 'vactive';
    dot.textContent = '●';
    dot.title = 'Aktueller Stand in Blender';
    idEl.append(dot);
  }
  const who = document.createElement('span');
  who.className = 'vwho' + (v.author === 'user' ? ' user' : '');
  who.textContent = v.author === 'user' ? 'Du' : 'Agent';
  const lbl = document.createElement('span');
  lbl.className = 'vlbl';
  lbl.textContent = v.label;
  lbl.title = v.label;
  top.append(idEl, who);
  text.append(top, lbl);
  const T = (s) => (window.chiselT ? window.chiselT(s) : s);
  const meta = [];
  if (v.parent && previous && v.parent !== previous.id) meta.push(T(`↳ abgezweigt von ${v.parent}`));
  if (added.length) meta.push((deleted ? T('gelöscht') + ': ' : '+ ') + added.slice(0, 3).join(', ') + (added.length > 3 ? ` +${added.length - 3}` : ''));
  if (meta.length) {
    const m = document.createElement('span');
    m.className = 'vmeta' + (deleted ? ' gone' : '');
    m.dataset.noi18n = '';
    m.textContent = meta.join(' · ');
    m.title = T(deleted ? 'gelöscht' : 'angelegt') + ': ' + added.join(', ');
    text.append(m);
  }

  const acts = document.createElement('span');
  acts.className = 'vacts';
  if (live.length) {
    const hidden = new Set(ui.state?.hidden || []);
    const shown = !live.every((n) => hidden.has(n));
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.innerHTML = shown ? EYE : EYE_OFF;
    eye.setAttribute('aria-pressed', String(shown));
    eye.setAttribute('aria-label', `Objekte von ${v.id} ${shown ? 'ausblenden' : 'einblenden'}`);
    eye.title = shown ? 'Nur im Viewer ausblenden' : 'Wieder einblenden';
    eye.addEventListener('click', (e) => { e.stopPropagation(); setHidden(live, shown); });
    acts.append(eye);
    if (canDelete()) {
      const del = document.createElement('button');
      del.type = 'button';
      del.innerHTML = BIN;
      del.setAttribute('aria-label', `Objekte von ${v.id} löschen`);
      del.title = 'Aus dem aktuellen Stand löschen (neuer Schritt)';
      del.addEventListener('click', (e) => { e.stopPropagation(); deleteObjects(live); });
      acts.append(del);
    }
  }
  b.append(chev, thumb, text, acts);

  const pick = () => {
    if (ui.mode === 'watch') setMode('light');
    loadVersion(v.id);
  };
  b.addEventListener('click', pick);
  b.addEventListener('keydown', (e) => { if (e.target === b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(); } });
  return b;
}

// ------------------------------------------------------------- actions
export async function setHidden(names, hide) {
  try {
    const res = await api('/api/objects/hide', { method: 'POST', body: JSON.stringify({ names, hidden: hide }) });
    if (ui.state) ui.state.hidden = res.hidden;
    renderVersions();
    hooks.renderObjects?.();
  } catch (err) { showError(err.message); }
}

export async function deleteObjects(names) {
  const list = names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ');
  if (!window.confirm(`„${list}“ löschen? Es entsteht ein neuer Schritt. Über den vorigen Schritt kommt es zurück.`)) return;
  try {
    const res = await api('/api/objects/delete', { method: 'POST', body: JSON.stringify({ names, version: ui.state?.active }) });
    if (res.version) loadVersion(res.version);
  } catch (err) { showError(err.message); }
}

for (const b of $('verView').querySelectorAll('button')) {
  b.addEventListener('click', () => {
    view.all = b.dataset.view === 'all';
    try { localStorage.setItem('chisel-steps', view.all ? 'all' : 'milestones'); } catch { /* storage blocked */ }
    renderVersions();
  });
}
$('verShowHidden').addEventListener('click', () => { view.showHidden = !view.showHidden; renderVersions(); });

hooks.renderVersions = renderVersions;
