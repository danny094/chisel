// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, hooks, ui, withToken } from './core.js';
import { setMode } from './mode.js';
import { loadVersion } from './scene.js';

// ------------------------------------------------------------- render
export function versionById(id) { return (ui.state?.versions || []).find((v) => v.id === id); }

export const MILESTONE_TOOLS = ['build', 'asset_generate', 'version_checkpoint', 'project_new', 'file_import'];
export const expanded = new Set();
export const isMilestone = (v) => (v.kind ? v.kind === 'milestone' : (v.author === 'user' || !v.tool || MILESTONE_TOOLS.includes(v.tool)));

export function versionGroups(versions) {
  // chronological: each milestone owns the steps that follow it
  const groups = [];
  for (const v of versions) {
    if (isMilestone(v) || !groups.length) groups.push({ head: v, steps: [] });
    else groups[groups.length - 1].steps.push(v);
  }
  return groups;
}

export function renderVersions() {
  const box = $('versions');
  const versions = ui.state?.versions || [];
  const groups = versionGroups(versions);
  $('verCount').textContent = versions.length ? `${groups.length} Meilensteine · ${versions.length} Checkpoints` : '';
  box.innerHTML = '';
  if (!versions.length) {
    box.innerHTML = '<p class="muted" style="margin:0">Noch keine Checkpoints.</p>';
    return;
  }
  const index = new Map(versions.map((v, i) => [v.id, i]));
  const all = $('showSteps').checked;
  for (const g of [...groups].reverse()) {
    if (g.steps.some((s) => s.id === ui.viewing)) expanded.add(g.head.id);
    const open = all || expanded.has(g.head.id);
    const items = open ? [...g.steps].reverse().map((v) => ({ v, step: true })) : [];
    for (const { v, step } of [...items, { v: g.head, step: false }]) {
      box.append(versionCard(v, step, step ? null : g, versions[index.get(v.id) - 1]));
    }
  }
}

export function versionCard(v, step, group, previous) {
  const b = document.createElement('div');
  b.className = 'ver' + (step ? ' step' : '');
  b.setAttribute('role', 'button');
  b.tabIndex = 0;
  b.setAttribute('aria-pressed', String(v.id === ui.viewing));
  b.setAttribute('aria-label', `${v.id}: ${v.label}`);
  {
    const thumb = document.createElement('span');
    thumb.className = 'thumb';
    thumb.style.backgroundImage = `url("${withToken(`/api/versions/${v.id}/thumb.png`)}")`;
    const row = document.createElement('span');
    row.className = 'row';
    const idEl = document.createElement('span');
    idEl.className = 'mono';
    idEl.textContent = v.id + (v.id === ui.state.active ? ' ●' : '');
    const who = document.createElement('span');
    who.textContent = v.author === 'user' ? 'Du' : 'Agent';
    if (v.author === 'user') who.className = 'user';
    row.append(idEl, who);
    const lbl = document.createElement('span');
    lbl.className = 'lbl';
    lbl.textContent = v.label;
    lbl.title = v.label;
    b.append(thumb, row, lbl);
    if (v.parent && previous && v.parent !== previous.id) {
      const br = document.createElement('span');
      br.className = 'branch';
      br.textContent = `↳ abgezweigt von ${v.parent}`;
      b.append(br);
    }
    if (group && group.steps.length && !$('showSteps').checked) {
      const t = document.createElement('button');
      t.type = 'button';
      t.className = 'steps';
      const open = expanded.has(v.id);
      t.setAttribute('aria-expanded', String(open));
      t.textContent = open ? `− ${group.steps.length} Schritte` : `+ ${group.steps.length} Schritte`;
      t.addEventListener('click', (e) => {
        e.stopPropagation();
        if (open) expanded.delete(v.id); else expanded.add(v.id);
        renderVersions();
      });
      b.append(t);
    }
    const pick = () => {
      if (ui.mode === 'watch') setMode('light');
      loadVersion(v.id);
    };
    b.addEventListener('click', pick);
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  }
  return b;
}

hooks.renderVersions = renderVersions;
