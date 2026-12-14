// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the "Hilfslinien" group in the layer panel: above the origin folders, because the lines belong to the whole
// model and not to one part. Eye per line and for all, a lock against moving by accident, rename by double click.
import { $ } from '../core.js';
import { ICON_CHEV, svgIcon } from '../folders.js';
import { inlineRename } from '../masks/rows.js';
import { EYE, EYE_OFF } from '../paint.js';
import { BIN } from '../versions.js';
import { deleteGuide, emit, gl, onGuides, patchGuide, setOff } from './state.js';
import { setGuideTool } from './tool.js';

const ICON_LINE = svgIcon('<path d="M4 19L20 5"/><circle cx="4" cy="19" r="1.6"/><circle cx="20" cy="5" r="1.6"/>', 14);
const ICON_CURVE = svgIcon('<path d="M4 19C8 6 16 18 20 5"/><circle cx="4" cy="19" r="1.6"/><circle cx="20" cy="5" r="1.6"/>', 14);
const ICON_LOCK = svgIcon('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 13);
const ICON_UNLOCK = svgIcon('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>', 13);
const ICON_PLUS = svgIcon('<path d="M12 5v14M5 12h14"/>', 14);

function button(cls, html, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.innerHTML = html;
  b.setAttribute('aria-label', label);
  b.title = label;
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

function headRow() {
  const row = document.createElement('div');
  row.className = 'lrow ghead';
  const allOff = gl.list.length > 0 && gl.list.every((g) => gl.off.has(g.id));
  const eye = button('eye', allOff ? EYE_OFF : EYE, allOff ? 'Alle Hilfslinien einblenden' : 'Alle Hilfslinien ausblenden',
    () => setOff(gl.list.map((g) => g.id), !allOff));
  eye.setAttribute('aria-pressed', String(!allOff));
  if (gl.list.length) eye.dataset.available = 'true';
  const chev = button('chev', ICON_CHEV, gl.collapsed ? 'Hilfslinien aufklappen' : 'Hilfslinien zuklappen',
    () => { gl.collapsed = !gl.collapsed; renderGuides(); });
  chev.setAttribute('aria-expanded', String(!gl.collapsed));
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = 'Hilfslinien';
  const tag = document.createElement('span');
  tag.className = 'gtag';
  tag.textContent = gl.list.length ? `${gl.list.length} · global` : 'global';
  row.append(eye, chev, name, tag, button('mini gplus', ICON_PLUS, 'Neue Hilfslinie zeichnen (L)', () => setGuideTool(true)));
  row.addEventListener('click', () => { gl.collapsed = !gl.collapsed; renderGuides(); });
  return row;
}

function guideRow(g) {
  const row = document.createElement('div');
  const shown = !gl.off.has(g.id);
  row.className = 'lrow gline' + (g.id === gl.sel ? ' active' : '') + (shown ? '' : ' off');
  row.setAttribute('role', 'treeitem');
  row.setAttribute('aria-selected', String(g.id === gl.sel));
  row.tabIndex = 0;
  const eye = button('eye', shown ? EYE : EYE_OFF, `Hilfslinie „${g.name}“ ${shown ? 'ausblenden' : 'einblenden'}`, () => setOff([g.id], shown));
  eye.setAttribute('aria-pressed', String(shown));
  const icon = document.createElement('span');
  icon.className = 'ficon gicon';
  icon.innerHTML = g.pts.some((q) => q.smooth) ? ICON_CURVE : ICON_LINE;
  icon.style.color = g.color;
  const name = document.createElement('span');
  name.className = 'name';
  name.dataset.noi18n = '';
  name.textContent = g.name + (g.mirror ? ' ⇋' : '') + (g.closed ? ' ○' : '');
  row.title = `${g.name}: ${g.pts.length} Punkte${g.mode === 'free' ? ', frei im Raum' : ''}${g.mirror ? ', gespiegelt' : ''}`;
  const lock = button('mini glock' + (g.locked ? ' on' : ''), g.locked ? ICON_LOCK : ICON_UNLOCK,
    g.locked ? 'Entsperren' : 'Sperren (nicht verschiebbar)', () => patchGuide(g, { locked: !g.locked }));
  const del = button('mini', BIN, `Hilfslinie „${g.name}“ löschen`, () => { if (window.confirm(`Hilfslinie „${g.name}“ löschen?`)) deleteGuide(g.id); });
  row.append(eye, icon, name, lock, del);
  row.addEventListener('click', () => { gl.sel = gl.sel === g.id ? null : g.id; gl.selPt = null; emit(); });
  name.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    inlineRename(name, g.name, 40, (n) => patchGuide(g, { name: n }), renderGuides);
  });
  return row;
}

export function renderGuides() {
  const box = $('guidesList');
  if (!box) return;
  const rows = [headRow()];
  if (!gl.collapsed) {
    for (const g of gl.list) rows.push(guideRow(g));
    if (!gl.list.length) {
      const p = document.createElement('div');
      p.className = 'lrow lempty';
      p.innerHTML = '<span class="eyepad"></span><span>L oder + zeichnet eine Linie auf das Modell</span>';
      rows.push(p);
    }
  }
  box.replaceChildren(...rows);
}

onGuides(renderGuides);
