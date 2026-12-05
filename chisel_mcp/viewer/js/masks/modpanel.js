// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the "Modifier" section of the mask panel, like Blender's modifier stack: one row per bevel with an eye
// (preview on/off), width and segments (icons from icons.js), a click on the name marks its edges, "Anwenden" makes it real geometry
// of the cage (asked first), ✕ removes it. Ctrl+B adds rows (bevelmodal.js).
import { $ } from '../core.js';
import { mk, toThree } from '../scene.js';
import { maskStatus, setSelMode, updateMaskBar } from './bar.js';
import { pushHistory, snapshot } from './edit.js';
import { bevelCage, trackMods } from './modifiers.js';
import { previewError, previewReady, evaluated } from './modview.js';
import { trackRules } from './ruletracking.js';
import { saveMask, saveModifiers } from './save.js';
import { clearElements, setElements } from './selection.js';
import { ekey, maskById } from './state.js';
import { icon } from '../icons.js';
import { remapSmooth } from './smoothbind.js';

const list = $('modList');
let shown = '';

function change(m, fn, text) {
  const before = snapshot(m);
  fn(m.modifiers);
  m.modifiers = m.modifiers.filter((x) => x.edges.length);
  pushHistory(m, {...before,modifiersOnly:true});
  saveModifiers(m); mk.dirty.add(m.id);
  if (text) maskStatus(text);
}

async function applyMod(m, i) {
  const mod = m.modifiers[i];
  if (mod.show === false || !previewReady(m)) {
    maskStatus('Zum Anwenden den Bevel einblenden und die Vorschau abwarten.',true); return;
  }
  if (!confirm(`Bevel anwenden (${mod.edges.length} ${mod.edges.length === 1 ? 'Kante' : 'Kanten'}, ${(mod.width * 1000).toFixed(2)} mm)?\n\nDie Rundung wird echte Geometrie im Gitter. Zurück geht es danach nur mit Rückgängig.`)) return;
  const shown = evaluated(m);
  let r;
  try { r = m.modifiers.filter(x => x.show !== false).length === 1 ? shown.native : await bevelCage(m, m.modifiers, i); } catch (err) { maskStatus(err.message, true); return; }
  if (maskById(mk.sel) !== m || m.modifiers[i] !== mod || !previewReady(m) || evaluated(m) !== shown) { maskStatus('Die Maske hat sich inzwischen geändert. Bitte noch einmal anwenden.', true); return; }
  const before = snapshot(m);
  const edges = new Set(r.faces.flatMap((f) => f.map((a, k) => ekey(a, f[(k + 1) % f.length]))));
  const otherRows = m.modifiers.filter((_,k) => k !== i);
  const remaining = otherRows.map((x) => ({ ...x, edges: x.edges
    .map(([a, b]) => [r.vmap[a], r.vmap[b]]).filter(([a, b]) => a != null && b != null && edges.has(ekey(a, b))) }))
    .filter((x) => x.edges.length);
  if (remaining.length !== m.modifiers.length-1 ||
      remaining.some((x,k) => x.edges.length !== otherRows[k].edges.length)) {
    maskStatus('Eine spätere Bevel-Kante würde ihre Zuordnung verlieren. Zuerst den Stapel anpassen.',true); return;
  }
  if (remaining.some(x => x.show !== false)) {
    const next = {...m,...r,cutVerts:new Set(r.cut_verts), planes:(r.planes || []).map(q => ({o:toThree(q.o),n:toThree(q.n)}))};
    try {
      const rest = await bevelCage(next,remaining);
      if (JSON.stringify(rest.faces) !== JSON.stringify(shown.faces) || rest.v.length !== shown.v.length ||
          rest.v.some((p,j) => !p.equals(shown.v[j]))) {
        maskStatus('Einzelnes Anwenden würde das sichtbare Stapelergebnis ändern.',true); return;
      }
    } catch (err) { maskStatus(err.message,true); return; }
    if (maskById(mk.sel) !== m || evaluated(m) !== shown || !previewReady(m)) return;
  }
  m.v = r.v; m.faces = r.faces; m.mir = r.mir; m.cutVerts = new Set(r.cut_verts);
  m.form_rules = r.form_rules; m.preciseFormEdit = true;
  m.rigid = r.rigid || null;
  m.planes = r.rigid ? r.planes.map((q) => ({ o: toThree(q.o), n: toThree(q.n).normalize() })) : [];
  m.modifiers = remaining;
  remapSmooth(m, r.vmap);
  trackMods(m);
  trackRules(m, snapshot(m));
  pushHistory(m, before);
  clearElements(); mk.selPts.clear();
  mk.dirty.add(m.id);
  if (!saveMask(m,{}, {topologyOnly:true})) return;
  maskStatus(`Bevel angewendet: ${r.bevel_faces.length} neue Flächen im Gitter (frei, sie behalten ihre Rundung).`);
}

function mark(m, mod) {  // a click on the name: its edges become the selection
  setSelMode('e');
  setElements(m, mod.edges.map(([a, b]) => ekey(a, b)));
  mk.dirty.add(m.id);
  updateMaskBar();
}

function row(m, mod, i) {
  const el = document.createElement('div');
  el.className = 'mod-row';
  const eye = document.createElement('button');
  eye.type = 'button'; eye.className = 'btn btn-small btn-ico';
  eye.append(icon(mod.show === false ? 'eye_off' : 'eye'));
  eye.title = mod.show === false ? 'Vorschau einschalten' : 'Vorschau ausschalten (auch „Netz erzeugen“ lässt ihn dann weg)';
  eye.setAttribute('aria-label', eye.title);
  eye.onclick = () => change(m, (ms) => { ms[i].show = ms[i].show === false; });
  const name = document.createElement('button');
  name.type = 'button'; name.className = 'btn btn-small mod-name';
  name.textContent = `Bevel · ${mod.edges.length} ${mod.edges.length === 1 ? 'Kante' : 'Kanten'}`;
  name.title = 'Kanten dieses Bevels markieren';
  name.onclick = () => mark(m, mod);
  const width = document.createElement('input');
  width.type = 'number'; width.min = '0.01'; width.max = '500'; width.step = '0.1'; width.style.width = '64px';
  width.value = (mod.width * 1000).toFixed(2); width.title = 'Breite in mm';
  width.onchange = () => {
    const mm = parseFloat(width.value);
    if (!(mm > 0 && mm <= 500)) { width.value = (mod.width * 1000).toFixed(2); return; }
    change(m, (ms) => { ms[i].width = mm / 1000; });
  };
  const segs = document.createElement('input');
  segs.type = 'number'; segs.min = '1'; segs.max = '12'; segs.step = '1'; segs.style.width = '44px';
  segs.value = mod.segments; segs.title = 'Segmente';
  segs.onchange = () => {
    const n = Math.round(Number(segs.value));
    if (!(n >= 1 && n <= 12)) { segs.value = mod.segments; return; }
    change(m, (ms) => { ms[i].segments = n; });
  };
  const apply = document.createElement('button');
  apply.type = 'button'; apply.className = 'btn btn-small btn-ico'; apply.append(icon('apply'));
  apply.title = 'Anwenden: die Rundung wird echte Geometrie im Gitter'; apply.setAttribute('aria-label', 'Anwenden');
  apply.onclick = () => applyMod(m, i);
  const del = document.createElement('button');
  del.type = 'button'; del.className = 'btn btn-small btn-ico'; del.append(icon('remove')); del.title = 'Bevel entfernen, die Kanten werden wieder scharf';
  del.setAttribute('aria-label', 'Bevel entfernen');
  del.onclick = () => change(m, (ms) => { ms.splice(i, 1); }, 'Bevel entfernt.');
  const mm = document.createElement('span'); mm.className = 'muted'; mm.textContent = 'mm';
  const sg = document.createElement('span'); sg.className = 'muted'; sg.textContent = 'Seg.';
  el.append(eye, name, width, mm, segs, sg, apply, del);
  return el;
}

function render() {
  const m = maskById(mk.sel);
  const err = m && previewError(m);
  const key = JSON.stringify([m?.id, m?.modifiers, err]);
  if (key === shown || list.contains(document.activeElement)) return;
  shown = key;
  list.replaceChildren();
  if (!m) return;
  if (!m.modifiers?.length) {
    const p = document.createElement('span');
    p.className = 'muted';
    p.textContent = 'Keine. Kanten wählen, Strg+B: Bevel als Modifier (Strg+Umschalt+B: Bevel direkt auf der Form).';
    list.append(p);
  } else {
    m.modifiers.forEach((mod,i) => list.append(row(m,mod,i)));
    if (m.modifiers.some(mod => mod.show !== false)) {
      const hint = document.createElement('small');
      hint.textContent = 'Vorschau: Basiselement anklicken und mit G verschieben. Neue Bevel-Elemente nach Anwenden bearbeiten.';
      list.append(hint);
    }
  }
  if (err) {
    const p = document.createElement('span');
    p.className = 'muted'; p.style.color = 'var(--danger, #e5534b)';
    p.textContent = 'Vorschau: ' + err;
    list.append(p);
  }
}
setInterval(render, 300);
