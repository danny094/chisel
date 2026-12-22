// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, fmtNum, hooks, showError, ui } from './core.js';
import { loadFolders, updateMarkers } from './folders.js';
import { cancelCreate, selectMask } from './masks/bar.js';
import { restore } from './masks/edit.js';
import { loadMasks } from './masks/state.js';
import { resetBackground } from './reference-background.js';
import { refPlanes } from './references.js';
import { dropModel, fold, mk, renderPins, scene, visibleNotes } from './scene.js';
import { refresh } from './state.js';
import { expanded, renderVersions, versionById } from './versions.js';

// ------------------------------------------------------------ projects
// the open project's name in the top bar; the start screen (js/start/) lists them all
export async function loadProjects() {
  const data = await api('/api/projects');
  $('projectName').textContent = data.current;
  for (const fn of hooks.projects || []) fn(data);
}

export function resetView() {
  hooks.resetRig?.();
  ui.viewing = null;
  ui.analysis = null;
  expanded.clear();
  dropModel();
  for (const plane of refPlanes.values()) { scene.remove(plane); plane.geometry.dispose(); plane.material.map?.dispose(); plane.material.dispose(); }
  refPlanes.clear();
  resetBackground();
  hooks.closeReferences?.();
  $('empty').hidden = false;
}

// true when the project is open; in Full Mode the server saves changes first and keeps Full Mode in the other project
export async function switchProject(name, create, onError = showError) {
  try {
    await api(create ? '/api/projects' : '/api/projects/open', { method: 'POST', body: JSON.stringify({ name }) });
  } catch (err) {
    onError(err.message);
    return false;
  }
  await onProjectChanged();
  return true;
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
  mk.objSel.clear();
  mk.active = null;
  mk.prepareMask = false;
  hooks.closeUv?.();
  for (const m of mk.list) mk.dirty.add(m.id);
  mk.list = [];
  mk.history.clear();
  mk.future.clear();
  mk.objUndo.length = 0;
  if (mk.partRedo) mk.partRedo.length = 0;
  if (ui.mode === 'full') { loadFolders(); loadMasks(); }
  await Promise.all([loadProjects(), refresh()]);
  const now = ui.state?.project || name;
  if (now && now !== before) showInfo(`Projekt gewechselt: jetzt „${now}“${before ? ` (vorher „${before}“)` : ''}. Versionen und Szene gehören zu diesem Projekt.`);
}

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
