// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, showError } from './core.js';

// ------------------------------------------------------- Bild tab: "Modelle laden"
// Lists the tested, freely licensed models (server: downloads.py). The person opens one, sees source, license,
// size and target folder, ticks "accept license" and starts the download; progress comes as job events.
const dl = { data: null, open: null, job: null, progress: null };

function esc(text) {
  return String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

const num = (x, d) => x.toFixed(d).replace('.', window.chiselLang === 'en' ? '.' : ',');
const STATE = { present: 'vorhanden', missing: 'fehlt', unknown: 'ComfyUI nicht angebunden', no_folder: 'kein Modellordner' };

export async function loadDownloads() {
  try {
    dl.data = await api('/api/downloads');
  } catch (e) { showError(e.message); return; }
  if (dl.data.running_job && !dl.job) dl.job = dl.data.running_job;
  render();
}

function render() {
  const data = dl.data;
  if (!data) return;
  const missing = data.models.filter((m) => m.status !== 'present').length;
  $('dlSummary').textContent = !data.bound ? '' : missing ? `${missing} nicht vorhanden` : 'alles da';
  const list = $('dlList');
  list.innerHTML = '';
  if (!data.bound) {
    const p = document.createElement('p');
    p.className = 'muted tip';
    p.textContent = data.hint || '';
    list.append(p);
  }
  for (const m of data.models) {
    const item = document.createElement('div');
    item.className = 'dlitem';
    item.setAttribute('role', 'listitem');
    const partial = m.files.some((f) => f.state === 'partial');
    const tag = m.status === 'present' ? '<span class="itag ok">vorhanden</span>'
      : `<span class="itag">${partial ? 'angefangen' : esc(STATE[m.status] || m.status)}</span>`;
    item.innerHTML = `<div class="dlhead"><b>${esc(m.title)}</b>${tag}</div>
      <div class="dlwhat">${esc(m.what)}</div>
      <div class="dlmeta">${num(m.size_gb, 1)} GB${m.status !== 'present' && m.missing_gb !== m.size_gb ? ` (fehlen ${num(m.missing_gb, 1)} GB)` : ''}
        · Lizenz <a href="${esc(m.license_url)}" target="_blank" rel="noopener">${esc(m.license)}</a>
        · <a href="${esc(m.source)}" target="_blank" rel="noopener">Quelle</a></div>`;
    const running = dl.job && dl.progress && dl.progress.model === m.id;
    if (running) {
      const box = document.createElement('div');
      box.innerHTML = `<div class="dlbar"><i style="width:${Math.round((dl.progress.value || 0) * 100)}%"></i></div>
        <div class="row between"><span class="dlpath">${esc(dl.progress.message || 'läuft')}</span>
        <button type="button" class="btn btn-small">Abbrechen</button></div>`;
      box.querySelector('button').addEventListener('click', () => api('/api/downloads/cancel', { method: 'POST', body: '{}' })
        .catch((e) => showError(e.message)));
      item.append(box);
    } else if (data.bound && m.status === 'missing') {
      if (dl.open === m.id) item.append(confirmBox(m));
      else {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-small';
        b.textContent = partial ? 'Weiter laden …' : 'Laden …';
        b.disabled = !!dl.job;
        b.style.alignSelf = 'flex-start';
        b.addEventListener('click', () => { dl.open = m.id; render(); });
        item.append(b);
      }
    }
    list.append(item);
  }
}

function confirmBox(m) {
  const box = document.createElement('div');
  box.className = 'dlconfirm';
  const files = m.files.filter((f) => f.state !== 'present')
    .map((f) => `<div class="dlpath">${esc(f.path)} · ${num(f.size_gb, 2)} GB</div>`).join('');
  box.innerHTML = `<div class="dlmeta">Ziel:</div>${files}
    ${m.restrictions ? `<div class="dlrestrict">${esc(m.restrictions)}</div>` : ''}
    <label class="icheck"><input type="checkbox"> Ich habe die Lizenz (${esc(m.license)}) gelesen und akzeptiere sie.</label>
    <span class="row" style="gap:6px"><button type="button" class="btn btn-small btn-primary" disabled>Lizenz akzeptieren und laden</button>
    <button type="button" class="btn btn-small">Abbrechen</button></span>`;
  const [check] = box.querySelectorAll('input');
  const [go, back] = box.querySelectorAll('button');
  check.addEventListener('change', () => { go.disabled = !check.checked; });
  back.addEventListener('click', () => { dl.open = null; render(); });
  go.addEventListener('click', async () => {
    go.disabled = true;
    try {
      const res = await api('/api/downloads', { method: 'POST', body: JSON.stringify({ id: m.id, accept_license: check.checked }) });
      dl.open = null;
      if (res.job_id) { dl.job = res.job_id; dl.progress = { model: m.id, value: 0, message: 'Startet …' }; }
    } catch (e) { showError(e.message); go.disabled = false; }
    await loadDownloads();
  });
  return box;
}

export function onDownloadJob(job) {
  if (job.kind !== 'model_download') return;
  if (dl.job && job.job_id !== dl.job) return;
  dl.job = job.job_id;
  const model = (dl.data?.models || []).find((m) => job.label === `Download: ${m.title}`);
  if (['queued', 'running'].includes(job.status)) {
    dl.progress = { model: model?.id, value: job.progress, message: job.message };
    const bar = document.querySelector('#dlList .dlbar i');
    const text = document.querySelector('#dlList .dlbar + .row .dlpath');
    if (bar && text) { bar.style.width = Math.round(job.progress * 100) + '%'; text.textContent = job.message || 'läuft'; return; }
    render();
    return;
  }
  dl.job = null;
  dl.progress = null;
  if (job.status === 'failed') showError(typeof job.error === 'string' ? job.error : 'Download fehlgeschlagen');
  loadDownloads();
}

$('dlWrap').addEventListener('toggle', () => { if ($('dlWrap').open) loadDownloads(); });
$('imgSetup').addEventListener('click', () => api('/api/setup/open', { method: 'POST', body: '{}' })
  .catch((e) => showError(e.message)));
