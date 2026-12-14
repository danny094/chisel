// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, showError, withToken } from './core.js';
import { addToPrompt, autoTrigger, compareTriggers, removeFromPrompt, triggerLine } from './loratrigger.js';

// ------------------------------------------------------- workspaces + Bild tab
// The "Bild" workspace makes pictures with Stable Diffusion (server: imaging.py, via the person's ComfyUI).
// LoRA switches, strengths, model, size and negative prompt are kept per project (images/settings.json).
const img = { data: null, current: null, job: null, settings: {}, loaded: false };
const BASES = { sdxl: 'SDXL', sd15: 'SD 1.5', sd2: 'SD 2', flux2: 'FLUX.2 klein', flux: 'FLUX.1' };
const QUALITY = { draft: 'Entwurf', normal: 'Normal', high: 'Hoch' };

export function setWorkspace(ws) {
  document.body.classList.toggle('ws-image', ws === 'image');
  $('imageWs').hidden = ws !== 'image';
  for (const b of $('wtabs').querySelectorAll('button')) b.setAttribute('aria-selected', String(b.dataset.ws === ws));
  try { localStorage.setItem('chisel-ws', ws); } catch { /* storage blocked */ }
  if (ws === 'image') loadImages().catch((e) => showError(e.message));
  else window.dispatchEvent(new Event('resize'));  // the 3D canvas was hidden: let it take its size again
}

$('wtabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-ws]');
  if (b) setWorkspace(b.dataset.ws);
});

export function restoreWorkspace() {
  let ws = '3d';
  try { ws = localStorage.getItem('chisel-ws') || '3d'; } catch { /* storage blocked */ }
  if (ws === 'image') setWorkspace('image');
}

function status(text, isError = false) {
  const el = $('imgStatus');
  el.textContent = text || '';
  el.hidden = !text;
  el.style.color = isError ? '#ffb4a8' : '';
}

export async function loadImages() {
  if ($('imageWs').hidden && img.loaded) return;
  const data = await api('/api/images');
  img.data = data;
  img.loaded = true;
  $('imgUnbound').hidden = data.bound;
  $('imgForm').hidden = !data.bound;
  const eng = $('imgEngine');
  eng.textContent = !data.bound ? 'nicht angebunden' : data.busy ? 'rechnet' : data.running ? 'ComfyUI läuft' : 'bereit';
  eng.className = 'itag' + (data.bound ? ' ok' : '');
  if (data.bound) {
    const way = data.runtime === 'windows' ? `Windows (${data.kind || 'Ordner'})` : 'WSL';
    const a = data.address || {};
    eng.textContent += ` · ${way}`;
    eng.title = `${data.comfy_dir}\nAdresse: ${a.url || ''}\n${a.why || ''}`;
  }
  if (!data.bound) { renderHistory(); return; }
  if (!img.formFilled) {
    img.settings = data.settings || {};
    fillForm();
    img.formFilled = true;
  } else {
    fillModels();
  }
  renderLoraDirs();
  renderHistory();
  load3dBackends();
}

function currentModel() {
  return img.data?.models?.find((m) => m.name === $('imgModel').value);
}

function fillModels() {
  const sel = $('imgModel');
  const keep = sel.value || img.settings.model;
  sel.innerHTML = '';
  for (const m of img.data.models) {
    const o = document.createElement('option');
    o.value = m.name;
    o.textContent = `${(m.title || m.name).replace(/\.(safetensors|gguf)$/, '')} · ${m.base_name}`;
    o.disabled = !m.usable;
    if (!m.usable) o.title = m.reason;
    sel.append(o);
  }
  const usable = img.data.models.filter((m) => m.usable);
  sel.value = usable.some((m) => m.name === keep) ? keep : (usable[0]?.name || '');
  if (!usable.length) status('Kein nutzbares Bildmodell gefunden (SDXL, SD 1.5 oder SD 2 als .safetensors in ComfyUIs Ordner checkpoints).', true);
  modelChanged(false);
}

function fillForm() {
  const s = img.settings;
  if (s.negative != null) $('imgNeg').value = s.negative;
  if (s.prompt) $('imgPrompt').value = s.prompt;
  if (s.quality) $('imgQuality').value = s.quality;
  $('imgSheet').checked = !!s.sheet;
  $('imgAutoTrigger').checked = autoTrigger(s);
  fillModels();
}

function modelChanged(save = true) {
  const m = currentModel();
  $('imgModelMeta').textContent = m ? [m.license, m.size_mb ? (m.size_mb / 1024).toFixed(1).replace('.', window.chiselLang === 'en' ? '.' : ',') + ' GB' : null,
    m.base === 'flux2' && m.preset?.cfg <= 1 ? '„Nicht im Bild“ wirkt erst ab CFG über 1' : null,
    m.base === 'flux' ? 'CFG ist hier die FLUX-Guidance (3,5 üblich), „Nicht im Bild“ wirkt nicht' : null].filter(Boolean).join(' · ') : '';
  const sizes = img.data.sizes[m?.base] || [[1024, 1024]];
  const sel = $('imgSize');
  const keep = sel.value || img.settings.size;
  sel.innerHTML = '';
  for (const [w, h] of sizes) {
    const o = document.createElement('option');
    o.value = `${w}x${h}`;
    o.textContent = `${w} × ${h}${w === h ? '' : w < h ? ' hoch' : ' quer'}`;
    sel.append(o);
  }
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  renderLoras();
  renderEmbeddings();
  fillSampler();
  sheetSize();
  if (save) saveSettings();
}

function loraState(name) {
  const s = img.settings.loras?.[name];
  return { on: !!s?.on, strength: s?.strength ?? 0.8, inserted: s?.inserted || null };
}

function setLora(name, patch) {
  img.settings.loras = img.settings.loras || {};
  img.settings.loras[name] = { ...loraState(name), ...patch };
  saveSettings();
}

function renderLoras() {
  const box = $('imgLoras');
  box.innerHTML = '';
  const base = currentModel()?.base;
  const loras = img.data.loras || [];
  if (!loras.length) {
    box.innerHTML = '<p class="muted tip" style="margin:4px 0 0">Keine LoRAs gefunden. Mit „+ LoRA hinzufügen“ einen Ordner angeben.</p>';
    return;
  }
  for (const l of loras) {
    const st = loraState(l.name);
    const fits = l.base === base;
    const on = st.on && fits;
    const row = document.createElement('div');
    row.className = 'ilora' + (on ? '' : ' off');
    row.setAttribute('role', 'listitem');
    const top = document.createElement('div');
    top.className = 'top';
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'sw';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(on));
    sw.setAttribute('aria-label', `LoRA ${l.name} an oder aus`);
    sw.disabled = !fits;
    sw.addEventListener('click', () => {
      const patch = { on: !on, inserted: null };
      if (!on && autoTrigger(img.settings)) patch.inserted = addToPrompt(l.trigger_words) || null;
      if (on) removeFromPrompt(st.inserted);  // only what switching on put in, if still unchanged
      setLora(l.name, patch);
      renderLoras();
    });
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = l.name.replace(/\.safetensors$/, '');
    nm.title = `${l.name}\n${l.folder || ''}`;
    const tag = document.createElement('span');
    tag.className = 'base' + (fits ? '' : ' bad');
    tag.textContent = fits ? (l.base_name || l.base) : `${l.base_name || l.base} · passt nicht zum Modell`;
    top.append(sw, nm, tag);
    row.append(top);
    if (fits) row.append(triggerLine(l, reloadLoras));
    if (on) {
      const str = document.createElement('label');
      str.className = 'str';
      const r = document.createElement('input');
      r.type = 'range'; r.min = '0'; r.max = '1.5'; r.step = '0.05'; r.value = String(st.strength);
      r.setAttribute('aria-label', `Stärke ${l.name}`);
      const v = document.createElement('span');
      v.textContent = Number(st.strength).toFixed(2);
      r.addEventListener('input', () => { v.textContent = Number(r.value).toFixed(2); });
      r.addEventListener('change', () => setLora(l.name, { strength: Number(r.value) }));
      str.append(r, v);
      row.append(str);
      const known = (l.trigger_words || []).map((w) => w.toLowerCase());
      const words = (l.tags || []).filter((w) => w && !known.includes(w.toLowerCase())).slice(0, 5);
      if (words.length) {
        const tags = document.createElement('div');
        tags.className = 'tags';
        tags.append('Häufige Tags: ');
        for (const w of words) {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = w;
          b.title = 'In den Prompt einfügen';
          b.addEventListener('click', () => { addToPrompt([w]); saveSettings(); });
          tags.append(b);
        }
        row.append(tags);
      }
    }
    box.append(row);
  }
}

function renderLoraDirs() {
  const box = $('imgLoraDirs');
  box.innerHTML = '';
  for (const d of img.data.lora_dirs_added || []) {
    const row = document.createElement('div');
    row.className = 'idir';
    const s = document.createElement('span');
    s.textContent = d;
    s.title = d;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-small';
    b.textContent = 'Entfernen';
    b.addEventListener('click', async () => {
      try { await api('/api/images/loras', { method: 'POST', body: JSON.stringify({ remove: d }) }); } catch (e) { showError(e.message); }
      await loadImages();
    });
    row.append(s, b);
    box.append(row);
  }
}

let saveTimer = null;
function saveSettings() {
  img.settings.model = $('imgModel').value;
  img.settings.size = $('imgSize').value;
  img.settings.quality = $('imgQuality').value;
  img.settings.negative = $('imgNeg').value;
  img.settings.prompt = $('imgPrompt').value;
  img.settings.sheet = $('imgSheet').checked;
  img.settings.autoTrigger = $('imgAutoTrigger').checked;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api('/api/images/settings', { method: 'POST', body: JSON.stringify(img.settings) }).catch(() => {}), 600);
}

// ------------------------------------------------------------ embeddings
function embState(name) {
  const s = img.settings.embeddings?.[name];
  return { on: !!s?.on, strength: s?.strength ?? 1, target: s?.target || 'prompt' };
}

function setEmb(name, patch) {
  img.settings.embeddings = img.settings.embeddings || {};
  img.settings.embeddings[name] = { ...embState(name), ...patch };
  saveSettings();
}

function renderEmbeddings() {
  const embs = img.data.embeddings || [];
  $('imgEmbWrap').hidden = !embs.length;
  const box = $('imgEmbs');
  box.innerHTML = '';
  const base = currentModel()?.base;
  for (const e of embs) {
    const st = embState(e.name);
    const fits = e.base === base && !e.error;
    const on = st.on && fits;
    const row = document.createElement('div');
    row.className = 'ilora' + (on ? '' : ' off');
    row.setAttribute('role', 'listitem');
    const top = document.createElement('div');
    top.className = 'top';
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'sw';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(on));
    sw.setAttribute('aria-label', `Embedding ${e.word} an oder aus`);
    sw.disabled = !fits;
    sw.addEventListener('click', () => { setEmb(e.name, { on: !on }); renderEmbeddings(); });
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = e.word;
    nm.title = `${e.name}\n${e.folder || ''}${e.error ? '\n' + e.error : ''}`;
    const tag = document.createElement('span');
    tag.className = 'base' + (fits ? '' : ' bad');
    tag.textContent = e.error ? 'nicht lesbar' : fits ? (e.base_name || e.base) : `${e.base_name || e.base} · passt nicht zum Modell`;
    top.append(sw, nm, tag);
    if (on) {
      const tgt = document.createElement('select');
      tgt.className = 'tgt';
      tgt.setAttribute('aria-label', `Wo ${e.word} wirkt`);
      for (const [v, t] of [['prompt', 'Prompt'], ['negative', 'Nicht im Bild']]) {
        const o = document.createElement('option');
        o.value = v; o.textContent = t; o.selected = st.target === v;
        tgt.append(o);
      }
      tgt.addEventListener('change', () => setEmb(e.name, { target: tgt.value }));
      top.append(tgt);
    }
    row.append(top);
    if (on) {
      const str = document.createElement('label');
      str.className = 'str';
      const r = document.createElement('input');
      r.type = 'range'; r.min = '0.1'; r.max = '1.5'; r.step = '0.05'; r.value = String(st.strength);
      r.setAttribute('aria-label', `Stärke ${e.word}`);
      const v = document.createElement('span');
      v.textContent = Number(st.strength).toFixed(2);
      r.addEventListener('input', () => { v.textContent = Number(r.value).toFixed(2); });
      r.addEventListener('change', () => setEmb(e.name, { strength: Number(r.value) }));
      str.append(r, v);
      row.append(str);
    }
    box.append(row);
  }
}

function activeEmbeddings() {
  const base = currentModel()?.base;
  return (img.data.embeddings || []).filter((e) => e.base === base && !e.error && embState(e.name).on)
    .map((e) => ({ name: e.name, strength: embState(e.name).strength, target: embState(e.name).target }));
}

// ------------------------------------------------------------ sampler (per model, per project)
function samplerState() {
  const m = currentModel();
  const p = m?.preset || { steps: { draft: 14, normal: 25, high: 40 }, cfg: 6.5, sampler: 'dpmpp_2m', scheduler: 'karras', clip_skip: 1, label: 'Standard' };
  const own = img.settings.samplers?.[m?.name] || {};
  return { preset: p, own, steps: own.steps ?? null, cfg: own.cfg ?? p.cfg, sampler: own.sampler || p.sampler,
    scheduler: own.scheduler || p.scheduler, clip_skip: own.clip_skip ?? p.clip_skip };
}

function fillOptions(sel, values, value) {
  sel.innerHTML = '';
  for (const v of values) {
    const o = document.createElement('option');
    o.value = v; o.textContent = v; o.selected = v === value;
    sel.append(o);
  }
}

function fillSampler() {
  const s = samplerState();
  const own = Object.keys(s.own).length > 0;
  $('imgPresetLabel').textContent = `${s.preset.label}${own ? ' · angepasst' : ''}`;
  $('imgSteps').value = s.steps ?? '';
  $('imgSteps').placeholder = String(s.preset.steps[$('imgQuality').value] ?? '');
  $('imgCfg').value = String(s.cfg);
  $('imgClipSkip').value = String(s.clip_skip);
  fillOptions($('imgSamplerName'), img.data.samplers || [s.sampler], s.sampler);
  fillOptions($('imgScheduler'), img.data.schedulers || [s.scheduler], s.scheduler);
  if (s.preset.kind && s.preset.kind !== 'standard' && !own) $('imgSampler').open = true;
}

function setSampler(patch) {
  const name = currentModel()?.name;
  if (!name) return;
  img.settings.samplers = img.settings.samplers || {};
  const own = { ...(img.settings.samplers[name] || {}), ...patch };
  for (const k of Object.keys(own)) if (own[k] === null || own[k] === '') delete own[k];
  img.settings.samplers[name] = own;
  fillSampler();
  saveSettings();
}

$('imgSteps').addEventListener('change', () => setSampler({ steps: $('imgSteps').value ? Number($('imgSteps').value) : null }));
$('imgCfg').addEventListener('change', () => setSampler({ cfg: Number($('imgCfg').value) }));
$('imgClipSkip').addEventListener('change', () => setSampler({ clip_skip: Number($('imgClipSkip').value) }));
$('imgSamplerName').addEventListener('change', () => setSampler({ sampler: $('imgSamplerName').value }));
$('imgScheduler').addEventListener('change', () => setSampler({ scheduler: $('imgScheduler').value }));
$('imgSamplerReset').addEventListener('click', () => {
  const name = currentModel()?.name;
  if (img.settings.samplers && name) delete img.settings.samplers[name];
  fillSampler();
  saveSettings();
});
$('imgQuality').addEventListener('change', fillSampler);

function activeLoras() {
  const base = currentModel()?.base;
  return (img.data.loras || []).filter((l) => l.base === base && loraState(l.name).on)
    .map((l) => ({ name: l.name, strength: loraState(l.name).strength }));
}

// ------------------------------------------------------------ history + preview
function renderHistory() {
  const items = img.data?.history || [];
  const box = $('imgHistory');
  box.innerHTML = '';
  if (img.current && !items.some((i) => i.id === img.current)) img.current = null;
  if (!img.current && items.length) img.current = items[0].id;
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'listitem');
    b.setAttribute('aria-current', String(it.id === img.current));
    b.title = it.prompt;
    const im = document.createElement('img');
    im.src = picUrl(it);
    im.alt = it.prompt.slice(0, 80);
    im.loading = 'lazy';
    b.append(im);
    b.addEventListener('click', () => { img.current = it.id; renderHistory(); });
    box.append(b);
  }
  if (!items.length) box.innerHTML = '<p class="muted tip">Noch leer.</p>';
  renderPreview();
}

// picture numbers count per project and come back after a delete, and the server lets the browser keep a
// picture for a year: without the creation time in the address, i0002 of another project (or a deleted one) shows
function picUrl(it) {
  return withToken(`/api/images/${it.id}.png?v=${encodeURIComponent(`${it.created || ''}-${it.seed ?? ''}`)}`);
}

function currentImage() {
  return (img.data?.history || []).find((i) => i.id === img.current);
}

function renderPreview() {
  const it = currentImage();
  $('imgView').hidden = !it;
  $('imgEmpty').hidden = !!it || !!img.job;
  $('imgActions').hidden = !it;
  const info = $('imgInfo');
  info.innerHTML = '';
  if (!it) return;
  $('imgView').src = picUrl(it);
  $('imgView').alt = it.prompt.slice(0, 120);
  const lines = [
    ['Prompt', it.prompt],
    it.negative ? ['Nicht im Bild', it.negative] : null,
    ['Modell', `${it.model.replace(/\.(safetensors|gguf)$/, '')} (${BASES[it.base] || it.base})`],
    it.loras?.length ? ['LoRAs', it.loras.map((l) => `${l.name.replace(/\.safetensors$/, '')} ${Number(l.strength).toFixed(2)}`).join(', ')] : null,
    it.embeddings?.length ? ['Embeddings', it.embeddings.map((e) => `${e.name.replace(/\.(safetensors|pt|bin)$/, '')}${e.target === 'negative' ? ' (negativ)' : ''} ${Number(e.strength).toFixed(2)}`).join(', ')] : null,
    ['Einstellungen', `${it.width} × ${it.height} · ${QUALITY[it.quality] || it.quality} (${it.steps} Schritte) · CFG ${it.cfg}${it.sampler ? ` · ${it.sampler}/${it.scheduler}` : ''}${it.clip_skip > 1 ? ` · Clip Skip ${it.clip_skip}` : ''} · Seed ${it.seed} · ${String(it.seconds).replace('.', window.chiselLang === 'en' ? '.' : ',')} s`],
    it.reference ? ['Referenz', it.reference] : null,
  ].filter(Boolean);
  for (const [k, v] of lines) {
    const d = document.createElement('div');
    const b = document.createElement('b');
    b.textContent = k + ': ';
    d.append(b, v);
    info.append(d);
  }
  $('imgRef').disabled = !!it.reference;
  if ($('img3dBackend').options.length) syncSheet3d();
  $('imgRef').textContent = it.reference ? `Referenz ${it.reference}` : 'Als Referenz';
}

async function load3dBackends() {
  try {
    const data = await api('/api/models');
    const sel = $('img3dBackend');
    const keep = sel.value;
    sel.innerHTML = '';
    for (const b of data.backends.filter((x) => x.available && (x.inputs || []).includes('image'))) {
      const o = document.createElement('option');
      o.value = b.id;
      o.textContent = b.name;
      o.dataset.views = b.views ? '1' : '';
      sel.append(o);
    }
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
    else if ([...sel.options].some((o) => o.value === 'trellis')) sel.value = 'trellis';
    $('img3d').disabled = !sel.options.length;
    $('img3d').title = sel.options.length ? '' : 'Kein 3D-Generator angebunden (Reiter 3D → Generatoren)';
    syncSheet3d();
  } catch { /* models list is optional here */ }
}

function syncSheet3d() {  // "alle Ansichten" only for generators that take several views
  const opt = $('img3dBackend').selectedOptions[0];
  const can = !!opt?.dataset.views;
  $('img3dSheetWrap').hidden = !can;
  $('img3dSheet').checked = can && !!currentImage()?.sheet;
}
$('img3dBackend').addEventListener('change', syncSheet3d);

// ------------------------------------------------------------ jobs
const lastSeen = new Map();  // job events can arrive before the generate request has answered
export function onImageJob(job) {
  if (job.kind !== 'image_generate') return;
  lastSeen.set(job.job_id, job);
  if (job.job_id !== img.job) return;
  const running = ['queued', 'running'].includes(job.status);
  $('imgProgress').hidden = !running;
  $('imgGo').disabled = running;
  if (running) {
    $('imgBar').style.width = Math.round((job.progress || 0) * 100) + '%';
    $('imgProgressText').textContent = job.message || 'läuft';
    $('imgEmpty').hidden = true;
    return;
  }
  img.job = null;
  if (job.status === 'failed') status(typeof job.error === 'string' ? job.error : 'Fehlgeschlagen', true);
  else if (job.status === 'cancelled') status('Abgebrochen.');
  else { status(''); img.current = null; }
  loadImages().catch((e) => showError(e.message));
}

$('imgForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const [w, h] = $('imgSize').value.split('x').map(Number);
  const seed = $('imgSeed').value ? Number($('imgSeed').value) : 0;
  saveSettings();
  status('');
  $('imgGo').disabled = true;
  try {
    const res = await api('/api/images/generate', { method: 'POST', body: JSON.stringify({
      prompt: $('imgPrompt').value, negative: $('imgNeg').value, model: $('imgModel').value,
      loras: activeLoras(), embeddings: activeEmbeddings(), seed, quality: $('imgQuality').value,
      sheet: $('imgSheet').checked, ...($('imgSheet').checked ? {} : { width: w, height: h }),
      ...(() => { const s = samplerState(); return { steps: s.steps || undefined, cfg: s.cfg, sampler: s.sampler,
        scheduler: s.scheduler, clip_skip: s.clip_skip }; })() }) });
    img.job = res.job_id;
    onImageJob(lastSeen.get(res.job_id) || { kind: 'image_generate', job_id: res.job_id, status: 'queued', progress: 0, message: 'Startet …' });
  } catch (err) {
    $('imgGo').disabled = false;
    status(err.message, true);
  }
});

$('imgCancel').addEventListener('click', () => {
  if (img.job) api('/api/tools/job_cancel', { method: 'POST', body: JSON.stringify({ job_id: img.job }) }).catch((e) => showError(e.message));
});

$('imgBind').addEventListener('click', async () => {
  const b = $('imgBind');
  b.disabled = true;
  b.textContent = 'Suche ComfyUI …';
  try { await api('/api/images/bind', { method: 'POST', body: '{}' }); } catch (e) { showError(e.message); }
  b.disabled = false;
  b.textContent = 'ComfyUI anbinden';
  img.formFilled = false;
  await loadImages();
});

$('imgReload').addEventListener('click', async () => {
  const b = $('imgReload');
  b.disabled = true;
  try { await api('/api/images/refresh', { method: 'POST', body: '{}' }); } catch (e) { showError(e.message); }
  b.disabled = false;
  await loadImages();
});

async function reloadLoras() {
  img.data = { ...img.data, ...(await api('/api/images')) };
  renderLoras();
}
$('imgTriggerSync').addEventListener('click', () => compareTriggers($('imgTriggerSync'), status, reloadLoras));
$('imgAutoTrigger').addEventListener('change', saveSettings);

$('imgLoraAdd').addEventListener('click', () => {
  const f = $('imgLoraForm');
  f.hidden = !f.hidden;
  $('imgLoraAdd').setAttribute('aria-expanded', String(!f.hidden));
  if (!f.hidden) $('imgLoraPath').focus();
});

$('imgLoraSave').addEventListener('click', async () => {
  const path = $('imgLoraPath').value.trim();
  if (!path) { status('Bitte einen Ordner oder eine .safetensors-Datei angeben.', true); return; }
  const b = $('imgLoraSave');
  b.disabled = true;
  try {
    await api('/api/images/loras', { method: 'POST', body: JSON.stringify({ path }) });
    $('imgLoraPath').value = '';
    status('');
  } catch (e) { status(e.message, true); }
  b.disabled = false;
  await loadImages();
});

$('imgModel').addEventListener('change', () => modelChanged());
for (const id of ['imgSize', 'imgQuality', 'imgNeg']) $(id).addEventListener('change', saveSettings);
function sheetSize() {  // a sheet always uses the model's widest size; show it in the size field
  const sel = $('imgSize');
  sel.disabled = $('imgSheet').checked;
  if (!sel.disabled) return;
  const ratio = (o) => { const [w, h] = o.value.split('x').map(Number); return w / h; };
  const widest = [...sel.options].sort((a, b) => ratio(b) - ratio(a))[0];
  if (widest) sel.value = widest.value;
}
$('imgSheet').addEventListener('change', () => { sheetSize(); saveSettings(); });
$('imgPrompt').addEventListener('change', saveSettings);

$('imgRef').addEventListener('click', async () => {
  const it = currentImage();
  if (!it) return;
  try {
    await api(`/api/images/${it.id}/reference`, { method: 'POST',
      body: JSON.stringify({ comment: `Erzeugtes Bild (${it.model.replace(/\.(safetensors|gguf)$/, '')}): ${it.prompt}`.slice(0, 1900) }) });
  } catch (e) { showError(e.message); }
  await loadImages();
});

$('img3d').addEventListener('click', async () => {
  const it = currentImage();
  if (!it) return;
  try {
    await api(`/api/images/${it.id}/to3d`, { method: 'POST', body: JSON.stringify({
      backend: $('img3dBackend').value, name: it.prompt.split(/[,.]/)[0].trim().slice(0, 40) || 'Generiert',
      sheet: !$('img3dSheetWrap').hidden && $('img3dSheet').checked }) });
    status('3D-Generator läuft (oben in der Leiste). Das Ergebnis erscheint im Reiter 3D als neue Version.');
  } catch (e) { status(e.message, true); }
});

$('imgReseed').addEventListener('click', () => {
  reuse(currentImage());
  $('imgSeed').value = '';
  $('imgForm').requestSubmit();
});

function reuse(it) {
  if (!it) return;
  $('imgPrompt').value = it.prompt;
  $('imgNeg').value = it.negative || '';
  if ([...$('imgModel').options].some((o) => o.value === it.model && !o.disabled)) $('imgModel').value = it.model;
  img.settings.loras = img.settings.loras || {};
  for (const name of Object.keys(img.settings.loras)) img.settings.loras[name].on = false;
  for (const l of it.loras || []) img.settings.loras[l.name] = { on: true, strength: l.strength };
  img.settings.embeddings = img.settings.embeddings || {};
  for (const name of Object.keys(img.settings.embeddings)) img.settings.embeddings[name].on = false;
  for (const e of it.embeddings || []) img.settings.embeddings[e.name] = { on: true, strength: e.strength, target: e.target };
  if (it.sampler) {  // the picture's own sampler settings become this model's settings
    img.settings.samplers = img.settings.samplers || {};
    img.settings.samplers[it.model] = { steps: it.steps, cfg: it.cfg, sampler: it.sampler, scheduler: it.scheduler,
      clip_skip: it.clip_skip || 1 };
  }
  $('imgQuality').value = it.quality;
  $('imgSheet').checked = !!it.sheet;
  modelChanged(false);
  $('imgSize').value = `${it.width}x${it.height}`;
  $('imgSeed').value = String(it.seed);
  saveSettings();
}

$('imgReuse').addEventListener('click', () => { reuse(currentImage()); status('Einstellungen übernommen (mit gleichem Seed).'); });

$('imgDelete').addEventListener('click', async () => {
  const it = currentImage();
  if (!it || !confirm(`Bild ${it.id} löschen? Das lässt sich nicht rückgängig machen.`)) return;
  try { await api(`/api/images/${it.id}`, { method: 'DELETE' }); } catch (e) { showError(e.message); }
  img.current = null;
  await loadImages();
});

export function onProjectImages() {  // another project: its own pictures and settings
  img.formFilled = false;
  img.current = null;
  if (!$('imageWs').hidden) loadImages().catch(() => {});
}
