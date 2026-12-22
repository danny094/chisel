// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Full Mode: the tool rail on the left of the 3D view (like ZBrush): one button per way of working (object,
// edit, sculpt, guide lines, threads) and next to it the tool column of the one in use (the shelves that used to
// float inside the view: object tools, mask tools, new mask, brushes). The mode menus in the head bars still work;
// the rail shows the same state and switches it with one click.
import { hooks, ui } from './core.js';
import { icon } from './icons.js';
import { workspace } from './masks/workmode.js';
import { mk } from './scene.js';
import { setMaskMode, updateMaskBar } from './masks/bar.js';
import { gl } from './guides/state.js';
import { setGuideTool } from './guides/tool.js';
import { exitSculpt } from './sculpt/ui.js';
import { setThreads } from './sculpt/threadtool.js';
import { sc } from './sculpt/state.js';
import { sm } from './sculpt/mesh.js';
import { th } from './sculpt/threads.js';

const row = document.querySelector('.vprow');

const rail = document.createElement('nav');
rail.className = 'toolrail';
rail.setAttribute('aria-label', 'Arbeitsweise');
const fly = document.createElement('div');
fly.className = 'toolfly';
fly.setAttribute('aria-label', 'Werkzeuge');
row.insertBefore(fly, row.firstChild);
row.insertBefore(rail, row.firstChild);
// the tool columns leave the 3D view and stand next to it
for (const id of ['maskObjTools', 'maskCreateTools', 'maskTools', 'sculptTools']) fly.append(document.getElementById(id));

const WAYS = [
  { id: 'object', icon: 'select', name: 'Objektmodus', tip: 'Masken wählen, verschieben, drehen (Tab wechselt zum Bearbeiten)' },
  { id: 'edit', icon: 'sel_face', name: 'Edit', tip: 'Freies Polygonnetz' },
  { id: 'retopo', icon: 'rings', name: 'Retopo', tip: 'Auf Vorlage' },
  { id: 'sculpt', icon: 'sc_mode', name: 'Sculpt', tip: 'Formen wie mit Ton: Pinsel, Remesh, Kugeln' },
  { id: 'guides', icon: 'guide_line', name: 'Hilfslinien', tip: 'Gewollte Kanten und Konturen auf das Modell legen (L)' },
  { id: 'threads', icon: 'sc_snake_hook', name: 'Fäden', tip: 'Teile verbinden und posen (T, im Sculptmodus)' },
];
const buttons = new Map();
for (const w of WAYS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'railbtn';
  b.title = `${w.name}: ${w.tip}`;
  b.setAttribute('aria-label', w.name);
  b.append(icon(w.icon));
  const label = document.createElement('span');
  label.className = 'raillabel';
  label.textContent = w.name;
  b.append(label);
  b.addEventListener('click', () => chooseWay(w.id));
  rail.append(b);
  buttons.set(w.id, b);
}

async function leaveSculpt() {
  if (sc.on && !(await exitSculpt())) return false;
  return true;
}

// also the start screen's new project: 'edit' or 'sculpt' (Full Mode must be on)
export async function chooseWay(id) {
  if (id === 'sculpt') { if (gl.on) setGuideTool(false); hooks.enterSculpt?.(); return update(); }
  if (id === 'threads') {
    if (!sc.on) hooks.enterSculpt?.();
    if (sm.mesh) setThreads(!th.on);
    return update();
  }
  if (sc.on && id==='edit') { await hooks.leaveForEdit?.(); return update(); }
  if (!(await leaveSculpt())) return update();
  if (id === 'guides') { setGuideTool(!gl.on); return update(); }
  if (gl.on) setGuideTool(false);
  setMaskMode(id === 'edit' || id === 'retopo' ? id : 'object');
  updateMaskBar();
  update();
}

hooks.chooseWay = chooseWay;

function current() {
  if (sc.on) return th.on ? 'threads' : 'sculpt';
  if (gl.on) return 'guides';
  return mk.sel != null || mk.creating || mk.prepareMask ?
    workspace(mk.list.find(m => m.id === mk.sel),mk.prepareMask) : 'object';
}

function update() {
  const full = ui.mode === 'full';
  rail.hidden = !full;
  const now = current();
  for (const [id, b] of buttons) b.setAttribute('aria-pressed', String(full && id === now));
  buttons.get('threads').disabled = !full;
  fly.hidden = !full || ![...fly.children].some((c) => !c.hidden);
}
// the state changes in many places (keys, menus, clicks in the view): follow it cheaply
setInterval(update, 250);
(hooks.mode ||= []).push(update);
update();
