// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, showError } from './core.js';

// -------------------------------------------------------------- models
export const STATUS = {
  bound: ['angebunden', 'ok'], bindable: ['bereit zum Anbinden', ''], blocked: ['gesperrt', 'no'],
  helper: ['Hilfsmodell', ''], unsupported: ['noch keine Vorlage', ''],
};

export async function loadModels() {
  const data = await api('/api/models');
  const box = $('models');
  box.innerHTML = '';
  const rows = [];
  for (const b of data.backends) {
    if (data.found.some((f) => f.id === b.id)) continue;  // shown with its scan entry
    rows.push({ id: b.id, name: b.name, status: b.available ? 'bound' : 'unsupported', reason: b.reason,
      meta: [b.inputs?.join('/'), b.license].filter(Boolean).join(' · '), builtin: true });
  }
  for (const f of data.found) {
    const meta = [f.inputs?.join('/'), f.license, f.vram_gb ? `${f.vram_gb} GB VRAM` : null].filter(Boolean).join(' · ');
    const models = f.models ? f.models.map((m) => m.name + (m.vision ? ' (Bild)' : '')).join(', ') : null;
    rows.push({ ...f, meta: models || meta, path: f.paths?.[0]?.path });
  }
  if (!rows.length) box.innerHTML = '<p class="muted" style="margin:0">Noch nichts gefunden. Unten ein Laufwerk scannen.</p>';
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'model';
    const info = document.createElement('span');
    info.className = 'info';
    info.textContent = r.name;
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = r.reason ? `${r.meta} · ${r.reason}` : r.meta;
    info.append(meta);
    if (r.path) {
      const p = document.createElement('span');
      p.className = 'meta path';
      p.textContent = r.path;
      p.title = r.path;
      info.append(p);
    }
    const [label, cls] = STATUS[r.status] || [r.status, ''];
    const tag = document.createElement('span');
    tag.className = 'tag ' + cls;
    tag.textContent = label;
    row.append(info, tag);
    if (r.status === 'bindable' || (r.status === 'bound' && !r.builtin)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-small act' + (r.status === 'bindable' ? ' btn-primary' : '');
      btn.textContent = r.status === 'bindable' ? 'Anbinden' : 'Entfernen';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = r.status === 'bindable' ? 'Prüfe …' : '…';
        try {
          if (r.status === 'bindable') await api('/api/models/bind', { method: 'POST', body: JSON.stringify({ id: r.id }) });
          else await api(`/api/models/bind/${r.id}`, { method: 'DELETE' });
        } catch (err) { showError(err.message); }
        await loadModels();
      });
      row.append(btn);
    }
    box.append(row);
  }
  if (data.scanned_at) {
    const note = document.createElement('p');
    note.className = 'muted';
    note.style.cssText = 'margin:0;font-size:11.5px';
    note.textContent = `Letzter Scan: ${data.scanned_at.replace('T', ' ')} (${data.roots.join(', ')})`;
    box.append(note);
  }
}

$('scanForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const roots = $('scanRoots').value.split(';').map((s) => s.trim()).filter(Boolean);
  const btn = $('scanBtn');
  btn.disabled = true;
  btn.textContent = 'Scannt …';
  try {
    const { job_id } = await api('/api/models/scan', { method: 'POST', body: JSON.stringify({ roots }) });
    for (let i = 0; i < 120; i++) {
      const res = await api('/api/tools/job_wait', { method: 'POST', body: JSON.stringify({ job_id, seconds: 5 }) });
      const st = res.structuredContent?.status;
      if (st && !['queued', 'running'].includes(st)) break;
    }
  } catch (err) { showError(err.message); }
  btn.disabled = false;
  btn.textContent = 'Scannen';
  await loadModels();
});
