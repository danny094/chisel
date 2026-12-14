// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- properties of the selected guide line, in a card under the layers: name, colour, course, mirror, closed,
// lock, and every straight piece with its exact angles. Typing an angle (or X / Y / Z) moves the piece's second
// point, keeping its length, so the person no longer has to trust their hand for a straight line.
import { $, hooks, ui } from '../core.js';
import { alongAxis, fmtDeg, pieceAngles, withAngles } from './angles.js';
import { toBlender, toThree } from '../scene.js';
import { drawGuides } from './draw.js';
import { snapControls } from './snapui.js';
import { stripSection } from './strippanel.js';
import { gl, guideById, onGuides, patchGuide, saveGuide } from './state.js';

export const COLORS = ['#F5B041', '#FF6B6B', '#4DD0E1', '#7DE3C2', '#B39DFF', '#F0F0F0'];
const card = $('guideProps');

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function check(label, on, change) {
  const l = el('label', 'check');
  const i = document.createElement('input');
  i.type = 'checkbox';
  i.checked = on;
  i.addEventListener('change', () => change(i.checked));
  l.append(i, ' ' + label);
  return l;
}
function section(title, ...body) {
  const d = el('details', 'psec');
  d.open = true;
  const b = el('div', 'pbody');
  b.append(...body);
  d.append(el('summary', null, title), b);
  return d;
}

function colorRow(g) {
  const row = el('div', 'gcolors');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Farbe');
  for (const c of COLORS) {
    const b = el('button', 'gswatch');
    b.type = 'button';
    b.style.background = c;
    b.setAttribute('aria-pressed', String(g.color.toUpperCase() === c));
    b.setAttribute('aria-label', `Farbe ${c}`);
    b.addEventListener('click', () => { gl.opts.color = c; patchGuide(g, { color: c }); });  // new lines take it too
    row.append(b);
  }
  const pick = document.createElement('input');
  pick.type = 'color';
  pick.value = g.color.toLowerCase();
  pick.title = 'Eigene Farbe';
  pick.setAttribute('aria-label', 'Eigene Farbe');
  pick.addEventListener('change', () => { gl.opts.color = pick.value.toUpperCase(); patchGuide(g, { color: pick.value }); });
  row.append(pick);
  return row;
}

function setPiece(g, i, b) {  // move the second point of piece i, then save and redraw
  g.pts[i + 1].p.copy(b);
  saveGuide(g);
  drawGuides();
  renderProps();
}

function angleInput(value, label, apply) {
  const i = document.createElement('input');
  i.type = 'number';
  i.step = '0.5';
  i.value = value == null ? '' : String(value);
  i.setAttribute('aria-label', label);
  i.addEventListener('change', () => { const v = Number(i.value); if (Number.isFinite(v)) apply(v); });
  return i;
}

function pieceRows(g) {
  const box = el('div', 'gpieces');
  const head = el('div', 'gpiece ghead2');
  head.append(el('span', null, 'Stück'), el('span', null, 'Neigung'), el('span', null, 'Richtung'), el('span', null, 'Länge'), el('span', null, 'Achse'));
  box.append(head);
  const n = g.pts.length;
  const pieces = g.closed ? n : n - 1;
  for (let i = 0; i < pieces; i++) {
    const a = g.pts[i].p; const b = g.pts[(i + 1) % n].p;
    const ang = pieceAngles(a, b);
    const row = el('div', 'gpiece');
    row.addEventListener('mouseenter', () => { gl.hiSeg = i; drawGuides(); });
    row.addEventListener('mouseleave', () => { gl.hiSeg = null; drawGuides(); });
    const label = el('span', 'mono', `${i + 1}–${(i + 1) % n + 1}`);
    const edit = i < n - 1 && !g.locked;  // the closing piece follows its two neighbours
    if (!edit) {
      row.append(label, el('span', 'mono', fmtDeg(ang.tilt)), el('span', 'mono', fmtDeg(ang.dir)), el('span', 'mono', `${ang.len.toFixed(3)} m`), el('span'));
      box.append(row);
      continue;
    }
    const axes = el('span', 'gaxes');
    for (const ax of ['x', 'y', 'z']) {
      const btn = el('button', null, ax.toUpperCase());
      btn.type = 'button';
      btn.title = `Entlang der ${ax.toUpperCase()}-Achse ausrichten`;
      btn.addEventListener('click', () => setPiece(g, i, alongAxis(a, b, ax)));
      axes.append(btn);
    }
    row.append(label,
      angleInput(ang.tilt, `Neigung von Stück ${i + 1}`, (v) => setPiece(g, i, withAngles(a, b, v, null))),
      angleInput(ang.dir, `Richtung von Stück ${i + 1}`, (v) => setPiece(g, i, withAngles(a, b, null, v))),
      el('span', 'mono', `${ang.len.toFixed(3)} m`), axes);
    box.append(row);
  }
  return box;
}

// the chosen point with its exact coordinates (Blender metres): typing a value puts it there
function pointSection(g) {
  const i = gl.selPt?.gid === g.id ? gl.selPt.i : -1;
  if (i < 0 || !g.pts[i]) return null;
  const row = el('div', 'gcoords');
  const c = toBlender(g.pts[i].p);
  ['X', 'Y', 'Z'].forEach((name, k) => {
    const l = el('label', 'mini-slider', name + ' ');
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.step = '0.001';
    inp.value = String(c[k]);
    inp.disabled = !!g.locked;
    inp.setAttribute('aria-label', `${name} von Punkt ${i + 1}`);
    inp.addEventListener('change', () => {
      const v = Number(inp.value);
      if (!Number.isFinite(v)) return;
      const next = toBlender(g.pts[i].p);
      next[k] = v;
      g.pts[i].p.copy(toThree(next));
      saveGuide(g);
      drawGuides();
    });
    l.append(inp);
    row.append(l);
  });
  return section(`Punkt ${i + 1}`, row, el('p', 'muted tip', 'G verschiebt den Punkt, danach X, Y oder Z für eine Achse und eine Zahl für den genauen Weg in m.'));
}

export function renderProps() {
  const g = ui.mode === 'full' ? guideById(gl.sel) : null;
  card.hidden = !g;
  if (!g) return;
  const name = document.createElement('input');
  name.className = 'gname';
  name.value = g.name;
  name.maxLength = 40;
  name.setAttribute('aria-label', 'Name der Linie');
  name.addEventListener('change', () => patchGuide(g, { name: name.value }));
  const seg = el('div', 'vseg');
  seg.setAttribute('role', 'group');
  for (const [mode, label] of [['surface', 'Auf Fläche'], ['free', 'Frei im Raum']]) {
    const b = el('button', null, label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(g.mode === mode));
    b.addEventListener('click', () => patchGuide(g, { mode }));
    seg.append(b);
  }
  const step = el('label', 'mini-slider', 'Raster mit Umschalt ');
  const sel = document.createElement('select');
  for (const s of [5, 15, 30, 45, 90]) sel.append(new Option(`${s}°`, String(s), false, s === gl.step));
  sel.addEventListener('change', () => { gl.step = Number(sel.value); });
  step.append(sel);
  card.replaceChildren(
    section('Linie', name, colorRow(g), seg,
      check('Spiegeln X', g.mirror, (v) => patchGuide(g, { mirror: v })),
      check('Geschlossen', g.closed, (v) => patchGuide(g, { closed: v })),
      check('Gesperrt', !!g.locked, (v) => patchGuide(g, { locked: v }))),
    ...[pointSection(g)].filter(Boolean),
    stripSection(g, section, el),
    section('Winkel', pieceRows(g), step,
      snapControls(),
      el('p', 'muted tip', 'Neigung: 0° waagerecht, 90° senkrecht. Richtung von oben: 0° = +X, 90° = +Y. Ändern verschiebt den zweiten Punkt, die Länge bleibt.')),
  );
}

onGuides(renderProps);
(hooks.mode ||= []).push(renderProps);
