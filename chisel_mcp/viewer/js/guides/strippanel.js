// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- "Netz aus der Linie" in the properties of the selected guide line. An open line makes a strip along it
// (width, side), a closed line fills its inside with a clean quad net (guidefill.js). Only two sliders: how wide and
// how coarse or fine the net is; the rows across follow from both, so the quads stay about square. A live preview
// shows the net on the model; "Netz anlegen" adds it to the selected mask (one undo step, sharing the points it
// lands on) or makes a new mask in the chosen folder.
import * as THREE from 'three';
import { api, hooks, ui } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, nextMaskColor, selectMask, suggestMaskName, updateMaskBar } from '../masks/bar.js';
import { pushHistory, snapshot } from '../masks/edit.js';
import { fillFor } from '../masks/guidefill.js';
import { strip, stripFor, withMirrorCopy } from '../masks/guidestrip.js';
import { saveMask } from '../masks/save.js';
import { runSeamJoin } from '../masks/seamjoin.js';
import { fromServer, maskById, masksOf } from '../masks/state.js';
import { ensureSurface, modelSnap } from '../masks/surface.js';
import { fold, mk, toBlender } from '../scene.js';
import { gl, guideById, onGuides } from './state.js';
import { renderProps } from './props.js';

const look = new THREE.Group();
look.renderOrder = 12;
gl.group.add(look);
const ui2 = { preview: true, append: false, seam: true };  // seam: the new mask meets its neighbours with the same points  // append: add to the chosen mask instead of a mask of its own

// slider 0..100 <-> size, on a log scale relative to the model (a head and a house need different millimetres)
const R = () => ensureSurface()?.r || 1;
const FINE = [0.15, 0.008];   // edge length: coarse .. fine (times the model radius)
const WIDE = [0.02, 0.6];     // strip width: narrow .. wide
const toSize = (t, [a, b]) => R() * a * (b / a) ** (t / 100);
const toSlider = (x, [a, b]) => Math.max(0, Math.min(100, (100 * Math.log(x / R() / a)) / Math.log(b / a)));

/** the net for line g with the current settings, mirrored when wanted: { v, faces, mir, mirrored, kind } */
export function netFor(g) {
  let net;
  if (g.closed) net = fillFor(g, strip.len);
  else {
    strip.across = Math.max(1, Math.min(32, Math.round(strip.width / strip.len)));
    net = stripFor(g, { ...strip, byCount: false });
    if (net) net.kind = 'strip';
  }
  return withMirrorCopy(net, mirrorWanted(g));
}

function clear() {
  for (const o of [...look.children]) { o.geometry?.dispose(); o.material?.dispose(); look.remove(o); }
}

/** the preview of the net for the selected line (yellow; faint where the model hides it) */
export function drawStripPreview() {
  clear();
  const g = ui.mode === 'full' && ui2.preview ? guideById(gl.sel) : null;
  if (!g || !ensureSurface()) return;
  const s = netFor(g);
  if (!s) return;
  // a little over the model (the net lies exactly on it and would sink into it half the time)
  const lift = ensureSurface().lift * 1.5;
  const up = s.v.map((p) => { const n = modelSnap(p).n; return n ? p.clone().addScaledVector(n, lift) : p; });
  const seg = [];
  const seen = new Set();
  for (const f of s.faces) f.forEach((a, k) => {
    const b = f[(k + 1) % f.length];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    seg.push(up[a], up[b]);
  });
  // only where it can be seen: lines drawn through the model looked as if the net lay inside the head
  for (const [opacity, depthTest] of [[0.95, true]]) {
    const geo = new THREE.BufferGeometry().setFromPoints(seg);
    const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf2c94c, transparent: true, opacity, depthTest, depthWrite: false }));
    l.renderOrder = 12;
    look.add(l);
  }
}

const appendTarget = () => (ui2.append ? maskById(mk.sel) : null);
function mirrorWanted(g) {
  const m = appendTarget();
  return m ? (m.mirror || g.mirror) : g.mirror;
}
// the line's own name for its mask (Stirn, Augenbraue …), numbered if the folder has one of that name already
function nameFor(g, folder) {
  const taken = new Set(masksOf(folder).map((x) => x.name.toLowerCase()));
  const base = (g.name || '').trim() || suggestMaskName(folder);
  if (!taken.has(base.toLowerCase())) return base;
  for (let k = 2; ; k++) if (!taken.has(`${base} ${k}`.toLowerCase())) return `${base} ${k}`;
}

// add the net to mask m: points that land on mask points become those points, faces turn to match the mask
function addToMask(m, s) {
  const before = snapshot(m);
  const tol = 0.35 * strip.len;
  const to = s.v.map((p) => {
    let best = -1; let bd = tol;
    m.v.forEach((q, j) => { const d = q.distanceTo(p); if (d < bd) { bd = d; best = j; } });
    return best;
  });
  s.v.forEach((p, i) => { if (to[i] < 0) { to[i] = m.v.length; m.v.push(p); m.mir.push(m.v.length - 1); } });
  if (m.mirror) s.mir.forEach((k, i) => { if (k !== i && m.mir[to[i]] === to[i]) m.mir[to[i]] = to[k]; });
  const dirs = new Set();
  for (const f of m.faces) f.forEach((a, k) => dirs.add(`${a},${f[(k + 1) % f.length]}`));
  let same = 0; let other = 0;
  for (const f of s.faces) f.forEach((a, k) => {
    const x = to[a]; const y = to[f[(k + 1) % f.length]];
    if (dirs.has(`${x},${y}`)) same++; else if (dirs.has(`${y},${x}`)) other++;
  });
  const turn = same > other;
  let added = 0;
  const had = new Set(m.faces.map((f) => f.slice().sort((a, b) => a - b).join(',')));
  for (const f0 of s.faces) {
    const g2 = (turn ? f0.slice().reverse() : f0).map((i) => to[i]);
    const key = g2.slice().sort((a, b) => a - b).join(',');
    if (new Set(g2).size === g2.length && !had.has(key)) { m.faces.push(g2); had.add(key); added++; }
  }
  const shared = to.filter((t) => t < before.v.length).length;
  pushHistory(m, before);
  mk.dirty.add(m.id);
  saveMask(m);
  renderFolders();
  updateMaskBar();
  return { added, shared };
}

async function makeNet(g) {
  if (!ensureSurface()) return;
  // every line makes a mask of its own (one colour per part: forehead, brows …); adding to the chosen mask is a
  // choice. Before, the first net's mask stayed chosen and every further line was added to it.
  const m = appendTarget();
  const s = netFor(g);
  if (!s) { maskStatus('Die Linie ist zu kurz für ein Netz.', true); return; }
  const note = s.mirrored ? ' (gespiegelt)' : (mirrorWanted(g) ? ' (liegt über der Mitte: ohne Spiegelbild)' : '');
  if (m) {
    const { added, shared } = addToMask(m, s);
    const join = shared ? `, ${shared} Punkte mit der Maske verbunden` : '';
    maskStatus(`Netz an „${m.name}“ angefügt: ${added} Vierecke${join}${note}. Strg+Z nimmt es zurück.`);
    ui2.append = false;  // one net at a time: the next line makes its own mask again
    renderProps();
    return;
  }
  const folder = fold.sel || maskById(mk.sel)?.folder || fold.list[0]?.id;
  if (!folder) { maskStatus('Erst einen Ordner anlegen (Rechtsklick aufs Modell → Ursprung setzen): dorthin kommt das Netz.', true); return; }
  const body = { folder, name: nameFor(g, folder), color: nextMaskColor(), mirror: s.mirrored,
    verts: s.v.map(toBlender), faces: s.faces, mir: s.mir };
  const res = await api('/api/masks', { method: 'POST', body: JSON.stringify(body) });
  if (!maskById(res.id)) mk.list.push(fromServer(res));
  fold.collapsed.delete(folder);
  selectMask(res.id);
  maskStatus(`„${res.name}“ aus ${s.faces.length} Vierecken angelegt${note}.`);
  if (ui2.seam) runSeamJoin({ quiet: true, label: res.name });  // borders onto the neighbours' points, no gaps
}

function slider(label, left, right, value, apply) {
  const box = document.createElement('div');
  box.className = 'netslider';
  const head = document.createElement('div');
  head.className = 'netslider-head';
  const name = document.createElement('span');
  name.textContent = label;
  const val = document.createElement('span');
  val.className = 'muted mono';
  head.append(name, val);
  const i = document.createElement('input');
  i.type = 'range'; i.min = '0'; i.max = '100'; i.step = '1';
  i.value = String(Math.round(value));
  i.setAttribute('aria-label', label);
  const ends = document.createElement('div');
  ends.className = 'netslider-ends muted';
  const l = document.createElement('span'); l.textContent = left;
  const r = document.createElement('span'); r.textContent = right;
  ends.append(l, r);
  const show = () => { val.textContent = apply(Number(i.value)); };
  i.addEventListener('input', () => { show(); drawStripPreview(); refreshInfo(); });
  show();
  box.append(head, i, ends);
  return box;
}

let info = null; let current = null;
function refreshInfo() {
  if (!info || !current) return;
  const s = netFor(current);
  if (!s) { info.textContent = ''; return; }
  const what = s.kind === 'grid' ? 'Gitter zwischen vier Ecken' : s.kind === 'circle' ? 'Ring mit Gitter innen' : 'Streifen';
  info.textContent = `${what} · ${s.faces.length} Vierecke`;
}

/** the section for the properties card of guide line g */
export function stripSection(g, section, el) {
  current = g;
  if (!strip.sized && ensureSurface()) {  // first use: sizes that fit the model
    strip.width = toSize(35, WIDE);
    strip.len = toSize(45, FINE);
    strip.sized = true;
  }
  const mm = (x) => `${(x * 1000).toFixed(x < 0.01 ? 1 : 0)} mm`;
  const parts = [];
  if (!g.closed) {
    parts.push(slider('Breite', 'schmal', 'breit', toSlider(strip.width, WIDE), (t) => { strip.width = toSize(t, WIDE); return mm(strip.width); }));
    const side = el('div', 'vseg');
    side.setAttribute('role', 'group');
    side.setAttribute('aria-label', 'Seite');
    for (const [k, label] of [['left', 'Links'], ['both', 'Beide'], ['right', 'Rechts']]) {
      const b = el('button', null, label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(strip.side === k));
      b.addEventListener('click', () => {
        strip.side = k;
        for (const x of side.children) x.setAttribute('aria-pressed', String(x === b));
        drawStripPreview();
      });
      side.append(b);
    }
    parts.push(side);
  }
  parts.push(slider('Maschen', 'grob', 'fein', toSlider(strip.len, FINE), (t) => { strip.len = toSize(t, FINE); return mm(strip.len); }));
  const prev = document.createElement('label');
  prev.className = 'check';
  const pi = document.createElement('input');
  pi.type = 'checkbox';
  pi.checked = ui2.preview;
  pi.addEventListener('change', () => { ui2.preview = pi.checked; drawStripPreview(); });
  prev.append(pi, ' Vorschau');
  info = el('p', 'muted tip', '');
  const go = el('button', 'btn btn-small btn-primary', 'Netz anlegen');
  go.type = 'button';
  go.addEventListener('click', () => makeNet(g).catch((e) => maskStatus(String(e.message || e), true)));
  const chosen = maskById(mk.sel);
  const join = document.createElement('label');
  join.className = 'check';
  const ji = document.createElement('input');
  ji.type = 'checkbox';
  ji.checked = ui2.append;
  ji.disabled = !chosen;
  ji.addEventListener('change', () => { ui2.append = ji.checked; renderProps(); });
  join.append(ji, chosen ? ` An „${chosen.name}“ anfügen` : ' An gewählte Maske anfügen');
  const seam = document.createElement('label');
  seam.className = 'check';
  const si = document.createElement('input');
  si.type = 'checkbox';
  si.checked = ui2.seam;
  si.addEventListener('change', () => { ui2.seam = si.checked; });
  seam.append(si, ' An Nachbarmasken anschließen');
  const target = appendTarget();
  const hint = el('p', 'muted tip', g.closed
    ? 'Geschlossene Linie: die Fläche darin wird gefüllt. Vier spitze Ecken geben ein Gitter zwischen den Ecken, eine runde Linie einen Ring mit Gitter innen.'
    : 'Offene Linie: ein Streifen entlang der Linie. Schließe die Linie, um eine Fläche zu füllen.');
  const where = el('p', 'muted tip', target ? `Kommt in die gewählte Maske „${target.name}“.`
    : `Wird eine eigene Maske „${(g.name || '').trim() || 'Maske'}“ mit eigener Farbe.`);
  refreshInfo();
  drawStripPreview();
  return section('Netz aus der Linie', hint, ...parts, prev, info, join, seam, go, where);
}

(hooks.mode ||= []).push(drawStripPreview);
onGuides(() => { if (!guideById(gl.sel)) current = null; drawStripPreview(); refreshInfo(); });
