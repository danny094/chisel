// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, fmtNum, hooks, showError, ui } from './core.js';
import { loadFolders, updateMarkers } from './folders.js';
import { cancelCreate, selectMask } from './masks/bar.js';
import { restore } from './masks/edit.js';
import { loadMasks } from './masks/state.js';
import { refPlanes } from './references.js';
import { dropModel, fold, mk, renderPins, scene, visibleNotes } from './scene.js';
import { refresh } from './state.js';
import { expanded, renderVersions, versionById } from './versions.js';

// ------------------------------------------------------------ projects
export async function loadProjects() {
  const data = await api('/api/projects');
  const sel = $('projectSelect');
  sel.innerHTML = '';
  for (const p of data.projects) {
    const opt = new Option(`${p.name} (${p.versions})`, p.name);
    opt.selected = p.name === data.current;
    sel.append(opt);
  }
}

export function resetView() {
  ui.viewing = null;
  ui.analysis = null;
  expanded.clear();
  dropModel();
  for (const plane of refPlanes.values()) { scene.remove(plane); plane.geometry.dispose(); plane.material.dispose(); }
  refPlanes.clear();
  $('empty').hidden = false;
}

export async function switchProject(name, create) {
  const sel = $('projectSelect');
  sel.disabled = $('newProject').disabled = true;
  try {
    await api(create ? '/api/projects' : '/api/projects/open', { method: 'POST', body: JSON.stringify({ name }) });
  } catch (err) {
    showError(err.message);
  }
  sel.disabled = $('newProject').disabled = false;
  await onProjectChanged();
}

export let infoTimer = null;
export function showInfo(message) {
  const el = $('bannerInfo');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(infoTimer);
  infoTimer = setTimeout(() => { el.hidden = true; }, 10000);
}

export async function onProjectChanged(name) {
  const before = ui.state?.project;
  resetView();
  fold.sel = null;
  fold.hidden = false;
  fold.list = [];
  updateMarkers();
  cancelCreate();
  selectMask(null);
  for (const m of mk.list) mk.dirty.add(m.id);
  mk.list = [];
  mk.history.clear();
  if (ui.mode === 'full') { loadFolders(); loadMasks(); }
  await Promise.all([loadProjects(), refresh()]);
  const now = ui.state?.project || name;
  if (now && now !== before) showInfo(`Projekt gewechselt: jetzt „${now}“${before ? ` (vorher „${before}“)` : ''}. Versionen und Szene gehören zu diesem Projekt.`);
}

$('projectSelect').addEventListener('change', (e) => switchProject(e.target.value, false));
$('newProject').addEventListener('click', () => {
  const name = window.prompt('Name des neuen Projekts (z. B. „Stadthaus“):');
  if (name && name.trim()) switchProject(name.trim(), true);
});
$('showSteps').addEventListener('change', renderVersions);

export function renderInfo() {
  const v = versionById(ui.viewing);
  $('vTitle').textContent = v ? `${v.id} · ${v.label}` : '–';
  $('vMeta').textContent = v ? `${v.author === 'user' ? 'Von dir' : 'Vom Agenten'} · ${v.created.replace('T', ' ')}${v.tool ? ' · ' + v.tool : ''}` : '';
  $('restore').hidden = !v || v.id === ui.state?.active || ui.state?.mode !== 'gui' && ui.state?.mode !== 'headless';
  const s = v?.stats;
  const a = ui.analysis;
  const rows = [];
  if (s) {
    rows.push(['Dreiecke', fmtNum(s.tris)], ['Vertices', fmtNum(s.verts)], ['Objekte', s.objects],
      ['Größe (m)', s.size.map((n) => n.toFixed(2).replace('.', window.chiselLang === 'en' ? '.' : ',')).join(' × ')]);
  }
  if (a && a.forVersion === ui.state?.active && v?.id === ui.state?.active) {
    const holes = a.objects.reduce((t, o) => t + o.boundary_edges, 0);
    const nm = a.objects.reduce((t, o) => t + o.non_manifold_edges, 0);
    const parts = a.objects.reduce((t, o) => t + o.parts, 0);
    const sym = a.objects.map((o) => o.symmetry_x_percent).filter((x) => x != null);
    rows.push(['Offene Kanten', `<span class="${holes ? 'warn' : 'good'}">${holes}</span>`],
      ['Nicht-manifold', `<span class="${nm ? 'warn' : 'good'}">${nm}</span>`],
      ['Teile', parts],
      ['Symmetrie X', sym.length ? Math.round(sym.reduce((t, x) => t + x, 0) / sym.length) + ' %' : '–']);
  }
  $('stats').innerHTML = rows.map(([k, val]) => `<div><dt>${k}</dt><dd>${val}</dd></div>`).join('')
    || '<p class="muted" style="margin:0">Keine Daten</p>';
}

export function renderNotes() {
  const box = $('notes');
  const all = (ui.state?.annotations || []).filter((n) => ui.showResolved || n.status === 'open');
  box.innerHTML = '';
  if (!all.length) {
    box.innerHTML = '<p class="muted" style="margin:0">Keine offenen Anmerkungen. Klicke im Viewport auf „Anmerkung“.</p>';
  }
  const pinned = visibleNotes();
  all.forEach((n) => {
    const row = document.createElement('div');
    row.className = 'note' + (n.status === 'open' ? '' : ' resolved');
    row.id = 'note-' + n.id;
    const num = document.createElement('span');
    num.className = 'num';
    const idx = pinned.findIndex((p) => p.id === n.id);
    num.textContent = idx >= 0 ? String(idx + 1) : '•';
    const body = document.createElement('span');
    body.dataset.noi18n = "";
    body.textContent = n.text;
    const meta = document.createElement('span');
    meta.className = 'meta';
    const ctx = n.context || {};
    meta.textContent = [ctx.object, ctx.where, n.status === 'resolved' ? 'erledigt' + (n.resolution ? ': ' + n.resolution : '') : null]
      .filter(Boolean).join(' · ');
    body.append(meta);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'del';
    del.setAttribute('aria-label', 'Anmerkung löschen');
    del.textContent = '×';
    del.addEventListener('click', async () => {
      try { await api(`/api/annotations/${n.id}`, { method: 'DELETE' }); await refresh(); } catch (err) { showError(err.message); }
    });
    row.append(num, body, del);
    box.append(row);
  });
  renderPins();
}

hooks.renderInfo = renderInfo;
