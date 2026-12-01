// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api, showError } from './core.js';

// ------------------------------------------------------- LoRA trigger words (Bild tab)
// Each LoRA shows its trigger words (server: lora_triggers.py). Sources: own (typed here), Civitai (by checksum,
// only after a click on "Trigger abgleichen"), from the file, or guessed from the training captions.
// Switching a LoRA on puts its words in front of the prompt; switching it off takes out only what was put in.

const SOURCE = {
  own: ['eigene', 'Von dir eingetragen'],
  civitai: ['Civitai', 'Offizielle Triggerwörter des Erstellers auf Civitai'],
  file: ['aus der Datei', 'Vom Trainer in die Datei geschrieben'],
  guess: ['vermutet', 'Aus den Trainings-Beschreibungen in der Datei geraten: kann falsch sein. Mit „Trigger abgleichen“ prüfen oder selbst eintragen.'],
};

const has = (text, w) => text.toLowerCase().includes(w.toLowerCase());

/** Put the words that are not in the prompt yet in front of it; returns what was inserted ('' = nothing). */
export function addToPrompt(words) {
  const p = $('imgPrompt');
  const missing = (words || []).filter((w) => w && !has(p.value, w));
  if (!missing.length) return '';
  const ins = missing.join(', ');
  p.value = p.value.trim() ? `${ins}, ${p.value.trim()}` : ins;
  return ins;
}

/** Take out exactly what addToPrompt put in, if it is still there unchanged. */
export function removeFromPrompt(ins) {
  if (!ins) return;
  const p = $('imgPrompt');
  const v = p.value;
  if (v.trim() === ins) p.value = '';
  else if (v.startsWith(`${ins}, `)) p.value = v.slice(ins.length + 2);
  else if (v.includes(`, ${ins}`)) p.value = v.replace(`, ${ins}`, '');
}

export function autoTrigger(settings) {
  return settings.autoTrigger !== false;
}

/** The "Trigger:" line under a LoRA: words to click, where they come from, edit. */
export function triggerLine(l, reload) {
  const line = document.createElement('div');
  line.className = 'trig';
  const words = l.trigger_words || [];
  line.append('Trigger: ');
  if (!words.length) {
    const none = document.createElement('span');
    none.className = 'none';
    none.textContent = l.civitai_checked === 'not_found' ? 'unbekannt (nicht auf Civitai)' : 'unbekannt';
    line.append(none);
  }
  for (const w of words) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'word';
    b.textContent = w;
    b.title = 'Vorn in den Prompt einfügen';
    b.addEventListener('click', () => { addToPrompt([w]); $('imgPrompt').dispatchEvent(new Event('change')); });
    line.append(b);
  }
  const src = SOURCE[l.trigger_source];
  if (src && words.length) {
    const s = document.createElement('span');
    s.className = `src ${l.trigger_source}`;
    s.textContent = src[0];
    s.title = src[1];
    line.append(s);
  }
  if (l.civitai?.url) {
    const a = document.createElement('a');
    a.href = l.civitai.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'civ';
    a.textContent = '↗';
    a.title = `Auf Civitai öffnen: ${l.civitai.model || ''}${l.civitai.version ? ` (${l.civitai.version})` : ''}`;
    a.setAttribute('aria-label', 'Auf Civitai öffnen');
    line.append(a);
  }
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'edit';
  edit.textContent = '✎';
  edit.title = 'Triggerwörter selbst eintragen';
  edit.setAttribute('aria-label', `Triggerwörter für ${l.name} bearbeiten`);
  edit.addEventListener('click', () => line.replaceWith(editLine(l, reload)));
  line.append(edit);
  return line;
}

function editLine(l, reload) {
  const form = document.createElement('div');
  form.className = 'trig editing';
  const input = document.createElement('input');
  input.value = (l.trigger_words || []).join(', ');
  input.placeholder = 'Wort, zweites Wort';
  input.spellcheck = false;
  input.setAttribute('aria-label', `Triggerwörter für ${l.name}, mit Komma getrennt`);
  const save = async (words) => {
    try {
      await api('/api/images/triggers', { method: 'POST', body: JSON.stringify({ name: l.name, words }) });
    } catch (e) { showError(e.message); }
    await reload();
  };
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'btn btn-small btn-primary';
  ok.textContent = 'Speichern';
  ok.addEventListener('click', () => save(input.value.split(',').map((w) => w.trim()).filter(Boolean)));
  form.append(input, ok);
  if (l.trigger_source === 'own') {
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'btn btn-small';
    reset.textContent = 'Automatisch';
    reset.title = 'Eigene Wörter löschen und wieder Civitai, die Datei oder die Vermutung nehmen';
    reset.addEventListener('click', () => save(null));
    form.append(reset);
  }
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn btn-small';
  cancel.textContent = 'Abbrechen';
  cancel.addEventListener('click', () => form.replaceWith(triggerLine(l, reload)));
  form.append(cancel);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); ok.click(); }
    if (e.key === 'Escape') { e.preventDefault(); cancel.click(); }
  });
  setTimeout(() => input.focus(), 0);
  return form;
}

/** "Trigger abgleichen": checksums of all LoRAs, then Civitai. Only on the person's click. */
export async function compareTriggers(button, status, reload) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Gleiche ab …';
  status('Prüfsummen der LoRAs werden berechnet und bei Civitai nachgeschlagen (nur die Prüfsumme geht raus) …');
  try {
    const r = await api('/api/images/triggers', { method: 'POST', body: JSON.stringify({ compare: true }) });
    const parts = [`${r.found.length} auf Civitai gefunden`];
    if (r.not_found.length) parts.push(`${r.not_found.length} nicht dort`);
    if (r.failed.length) parts.push(`${r.failed.length} fehlgeschlagen (${r.failed[0].error})`);
    status(`Trigger abgeglichen: ${parts.join(', ')}.`, r.failed.length > 0 && !r.found.length);
  } catch (e) { status(e.message, true); }
  button.disabled = false;
  button.textContent = label;
  await reload();
}
