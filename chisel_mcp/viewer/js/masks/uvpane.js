// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the UV view (Full mode) next to the 3D view, like Blender's "UV Editing": the masks unwrapped by Blender
// (/api/masks/uv, mask_uv.py), every mask its own island in its colour. Pointing at an island lights its mask up in
// the 3D view (mk.uvHot), a click makes it the mask being edited, the chosen masks are outlined. U or the UV button
// opens and closes it. Read only: the layout is Blender's; after edits "Neu abwickeln" asks Blender again.
import { $, api, hooks, isTyping, ui } from '../core.js';
import { mk } from '../scene.js';
import { selectMask } from './bar.js';
import './uvexport.js';

const uv = { data: null, hot: null, sig: '', box: null, request: 0 };
mk.uvHot = null;
const canvas = $('uvCanvas');
const g = canvas.getContext('2d');
const info = (t) => { $('uvInfo').textContent = t; };
const sigOf = () => [ui.state?.project, ...mk.list.map((m) => `${m.id}:${m.v.length}:${m.faces.length}:${m.changed || m.created || ''}`)].join('|');
const pane = $('uvPane');
const available = () => ui.mode === 'full' && document.body.classList.contains('edit-studio') &&
  !mk.creating && !mk.modal && !mk.drag && !$('uvToggle').disabled;

async function load() {
  if (!available() || pane.hidden) return;
  const request = ++uv.request, signature = sigOf();
  info('Blender wickelt ab …');
  try {
    const result = await api('/api/masks/uv');
    if (request !== uv.request || pane.hidden) return;
    uv.data = result.masks || [];
    uv.sig = signature;
    info(`${uv.data.length} ${uv.data.length === 1 ? 'Maske' : 'Masken'} abgewickelt. Auf eine Insel zeigen: die Maske leuchtet im 3D auf.`);
  } catch (err) {
    if (request !== uv.request || pane.hidden) return;
    uv.data = [];
    info('Abwickeln fehlgeschlagen: ' + err.message);
  }
  draw();
}

function frame() {  // the 0..1 square, as big as fits, centred
  const w = canvas.width; const h = canvas.height; const pad = 19 * devicePixelRatio;
  const s = Math.max(10, Math.min(w, h) - 2 * pad);
  return { x: (w - s) / 2, y: (h - s) / 2, s };
}
const toPx = (b, [u, v]) => [b.x + u * b.s, b.y + (1 - v) * b.s];

function draw() {
  const b = (uv.box = frame());
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#17181c'; g.fillRect(b.x, b.y, b.s, b.s);
  g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 1;
  for (let k = 1; k < 10; k++) {
    const t = b.s * k / 10;
    g.beginPath(); g.moveTo(b.x + t, b.y); g.lineTo(b.x + t, b.y + b.s); g.moveTo(b.x, b.y + t); g.lineTo(b.x + b.s, b.y + t); g.stroke();
  }
  g.strokeStyle = 'rgba(255,255,255,.25)'; g.strokeRect(b.x, b.y, b.s, b.s);
  const dpr = devicePixelRatio;
  g.font = `${11 * dpr}px system-ui`; g.fillStyle = '#aaa9ad';
  g.fillText('1', b.x - 12 * dpr, b.y + 4 * dpr);
  g.fillText('0', b.x - 12 * dpr, b.y + b.s);
  g.fillText('0', b.x, b.y + b.s + 13 * dpr);
  g.fillText('1', b.x + b.s - 5 * dpr, b.y + b.s + 13 * dpr);
  for (const m of uv.data || []) {
    const hot = m.id === uv.hot;
    const chosen = m.id === mk.sel || mk.objSel?.has(m.id);
    for (const f of m.faces) {
      if (!f) continue;
      g.beginPath();
      f.forEach((c, i) => { const [x, y] = toPx(b, c); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      g.closePath();
      g.globalAlpha = hot ? 0.75 : 0.4; g.fillStyle = m.color; g.fill(); g.globalAlpha = 1;
      g.strokeStyle = chosen ? '#ffb347' : hot ? '#7de3c2' : 'rgba(255,255,255,.45)';
      g.lineWidth = (chosen || hot ? 1.6 : 0.8) * devicePixelRatio;
      g.stroke();
    }
  }
}

function inside(pt, f) {
  let hit = false;
  for (let i = 0, j = f.length - 1; i < f.length; j = i++) {
    const [xi, yi] = f[i]; const [xj, yj] = f[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi || 1e-12) + xi) hit = !hit;
  }
  return hit;
}
function maskAt(ev) {  // the mask whose island is under the mouse
  if (!uv.box || !uv.data) return null;
  const r = canvas.getBoundingClientRect();
  const x = (ev.clientX - r.left) * devicePixelRatio; const y = (ev.clientY - r.top) * devicePixelRatio;
  const p = [(x - uv.box.x) / uv.box.s, 1 - (y - uv.box.y) / uv.box.s];
  for (const m of uv.data) for (const f of m.faces) if (f && inside(p, f)) return m;
  return null;
}
function setHot(id) {
  if (id === uv.hot) return;
  for (const x of [uv.hot, id]) if (x) mk.dirty.add(x);  // the 3D view lights the mask up (draw.js)
  uv.hot = mk.uvHot = id;
  draw();
}
canvas.addEventListener('mousemove', (ev) => {
  const m = maskAt(ev);
  setHot(m?.id || null);
  if (m) info(m.path);
});
canvas.addEventListener('mouseleave', () => setHot(null));
canvas.addEventListener('click', (ev) => {
  if (!available() || uv.sig !== sigOf()) return;
  const m = maskAt(ev);
  if (m) selectMask(m.id);
});

function setOpen(open) {
  if (open && !available()) return;
  pane.hidden = !open;
  $('uvToggle').setAttribute('aria-pressed', String(open));
  if (!open) { uv.request++; setHot(null); return; }
  if (!uv.data || uv.sig !== sigOf()) load(); else draw();
}
$('uvToggle').addEventListener('click', () => setOpen($('uvPane').hidden));
$('uvClose').addEventListener('click', () => setOpen(false));
$('uvRefresh').addEventListener('click', load);
hooks.closeUv = () => setOpen(false);
(hooks.projects ||= []).push(({ current }) => {
  if (uv.project !== current) { uv.project = current; uv.data = null; setOpen(false); }
});
window.addEventListener('keydown', (e) => {  // U: open / close (Full mode, nothing running, not typing)
  if (!pane.hidden && e.key === 'Escape' && e.target.closest?.('#uvPane')) { e.preventDefault(); setOpen(false); return; }
  if (e.key.toLowerCase() !== 'u' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !available()) return;
  if (isTyping(e.target)) return;
  e.preventDefault();
  setOpen($('uvPane').hidden);
});
new ResizeObserver(() => {  // the frame around the canvas decides its size (the canvas itself is laid out absolute)
  const box = canvas.parentElement;
  canvas.width = Math.max(1, Math.round(box.clientWidth * devicePixelRatio));
  canvas.height = Math.max(1, Math.round(box.clientHeight * devicePixelRatio));
  draw();
}).observe(canvas.parentElement);
setInterval(() => {  // the masks changed since the unwrap: say so (asking Blender again is a click)
  if (!$('uvPane').hidden && uv.data && uv.sig !== sigOf() && !mk.modal) info('Masken geändert – „Neu abwickeln“ zeigt den neuen Stand.');
  if (!$('uvPane').hidden) draw();  // the chosen mask's outline follows the selection
}, 1000);
