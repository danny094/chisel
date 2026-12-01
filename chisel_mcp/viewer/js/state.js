// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, hooks, showError, ui, withToken } from './core.js';
import { loadDownloads, onDownloadJob } from './downloads.js';
import { loadFolders } from './folders.js';
import { loadImages, onImageJob, onProjectImages } from './images.js';
import { onJob } from './loop.js';
import { loadMasks } from './masks/state.js';
import { fullNote, setMode } from './mode.js';
import { loadModels } from './models.js';
import { renderObjects } from './objects.js';
import { loadProjects, onProjectChanged, renderInfo, renderNotes } from './projects.js';
import { renderRefs } from './references.js';
import { loadVersion } from './scene.js';
import { renderVersions } from './versions.js';

// ------------------------------------------------------------- state
export async function refresh() {
  const state = await api('/api/state');
  const prevActive = ui.state?.active;
  ui.state = state;
  $('mcpUrl').textContent = state.server?.mcp || '';
  if (state.locked && ui.mode !== 'full') setMode('full');
  if (!state.locked && ui.mode === 'full') setMode('light');
  $('modes').querySelector('[data-mode="full"]').title = state.mode === 'gui' ? '' : 'Nur mit Blender-Oberfläche verfügbar';
  if (!ui.viewing && state.active) loadVersion(state.active);
  else if ((ui.mode === 'watch' || ui.mode === 'full') && state.active && state.active !== prevActive) loadVersion(state.active);
  fullNote();
  renderVersions();
  renderInfo();
  renderNotes();
  renderRefs();
  renderObjects();
}

export function connect() {
  const es = new EventSource(withToken('/api/events'));
  const conn = $('conn');
  es.onopen = () => { conn.classList.remove('off'); $('connText').textContent = 'Blender verbunden'; refresh().catch((e) => showError(e.message)); };
  es.onerror = () => { conn.classList.add('off'); $('connText').textContent = 'Getrennt, verbinde neu …'; };
  for (const name of ['version', 'active', 'annotation', 'lock', 'reference', 'hidden']) {
    es.addEventListener(name, () => refresh().catch((e) => showError(e.message)));
  }
  es.addEventListener('job', (e) => { try { const j = JSON.parse(e.data); onJob(j); onImageJob(j); onDownloadJob(j); } catch { /* ignore */ } });
  es.addEventListener('images', () => { loadImages().catch(() => {}); if ($('dlWrap').open) loadDownloads(); });
  es.addEventListener('downloads', () => loadDownloads());
  es.addEventListener('project', (e) => {
    let name = null;
    try { name = JSON.parse(e.data).name; } catch { /* ignore */ }
    onProjectChanged(name).catch((err) => showError(err.message));
    onProjectImages();
  });
  es.addEventListener('version', () => loadProjects().catch(() => {}));
  es.addEventListener('folders', () => { if (ui.mode === 'full') { loadFolders(); loadMasks(); } });
  es.addEventListener('masks', () => { if (ui.mode === 'full') loadMasks(); });
  es.addEventListener('guides', () => hooks.guidesChanged?.());
  es.addEventListener('models', () => loadModels().catch(() => {}));
}
