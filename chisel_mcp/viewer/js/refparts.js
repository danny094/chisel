// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Parts in a reference picture ("Teile im Bild"): the picture tinted by the parts an agent (or the person)
// marked, with the boxes on top. Views (dashed) and parts (in their colour) can be moved and resized by dragging,
// relabelled, deleted, or drawn new ("Ansicht ziehen" / "Teil ziehen"). "Speichern" sends all boxes to the server,
// which recomputes the tint and warnings from the reference picture.
import { $, api, showError, withToken } from './core.js';
import { refresh } from './state.js';
import { drawRefParts } from './refparts_draw.js';
import { appendCorner, inBox, nearStart, polygonBox, polygonCursor, validPolygon } from './refparts_polygon.js';

const LABELS = {
  humanoid: ['head', 'torso', 'pelvis', 'arm_L', 'arm_R', 'hand_L', 'hand_R', 'leg_L', 'leg_R', 'foot_L', 'foot_R'],
  quadruped: ['head', 'neck', 'torso', 'tail', 'leg_FL', 'leg_FR', 'leg_BL', 'leg_BR', 'paw_FL', 'paw_FR', 'paw_BL', 'paw_BR'],
  furniture: ['top', 'apron', 'leg_FL', 'leg_FR', 'leg_BL', 'leg_BR', 'seat', 'back', 'armrest_L', 'armrest_R', 'legs', 'frame'],
  vehicle: ['body', 'hood', 'roof', 'windows', 'bumper_front', 'bumper_rear', 'wheel_FL', 'wheel_FR', 'wheel_BL', 'wheel_BR', 'lights'],
  other: [],
};
const IGNORE = 'ignore';  // a box with this name takes what it covers out (refparts/sheet.py)
const dlg = $('rpDialog');
const svg = $('rpSvg');
let st = null;  // { rid, w, h, kind, views, parts, legend, sel: { type, i } | null, tool, drag, dirty }

export function openRefParts(ref) {
  const stored = ref.parts || {};
  st = {
    rid: ref.id, w: ref.width, h: ref.height, kind: stored.kind || stored.views?.[0]?.kind || 'humanoid', legend: stored.legend || {},
    views: (stored.views || []).map((v) => ({ id: v.id, view: v.view, box: [...v.box], kind: v.kind, figure: v.figure, part: v.part })),
    parts: (stored.markings || [
      ...(stored.parts || []),
      ...(stored.views || []).flatMap(v => (v.ignore || []).map(g => ({ ...g, view: v.id, label: IGNORE }))),
    ]).map(({ view, label, box, points }) => ({
      view, label, box: points?.length ? polygonBox(points) : [...box], points: points?.map(p => [...p]) || null,
    })),
    sel: null, tool: null, drag: null, poly: null, dirty: false, saving: false,
  };
  setTool(null);
  $('rpTitle').textContent = `Teile im Bild · ${ref.id}`;
  $('rpKind').value = st.kind;
  $('rpImg').src = withToken(`/api/references/${ref.id}.png`);
  showTint(!!ref.parts);
  svg.setAttribute('viewBox', `0 0 ${st.w} ${st.h}`);
  fillLabels();
  warnings(stored.warnings || []);
  status(ref.parts ? `${stored.parts?.length || 0} Teile, ${stored.author === 'user' ? 'von dir' : 'vom Agenten'} markiert.`
    : 'Noch keine Teile. Erst eine Ansicht ziehen, dann Teile darin.');
  draw();
  dlg.showModal();
}

function showTint(has) {
  const over = $('rpOver');
  over.hidden = !has || !$('rpTint').checked;
  if (has) over.src = withToken(`/api/references/${st.rid}/parts.png?t=${Date.now()}`);
}

function fillLabels() {
  $('rpLabels').replaceChildren(...[...(LABELS[st.kind] || []), IGNORE].map((l) => Object.assign(document.createElement('option'), { value: l })));
}

function status(text) { $('rpStatus').textContent = text; }

function warnings(list) {
  const ul = $('rpWarn');
  ul.replaceChildren(...list.map((w) => Object.assign(document.createElement('li'), { textContent: w })));
  ul.hidden = !list.length;
}

function colour(label) { return label === IGNORE ? '#8a8a8a' : st.legend[label] || '#d8d8d8'; }

function draw() {
  drawRefParts(svg, st, colour);
  const s = st.sel;
  const item = s && (s.type === 'view' ? st.views[s.i] : st.parts[s.i]);
  const polygon = st.poly;
  $('rpDel').disabled = !item || !!polygon || st.saving;
  $('rpReplaceBox').hidden = st.saving || !!polygon || !(s?.type === 'part' && item && !item.points);
  $('rpFinishPolygon').hidden = !polygon;
  $('rpFinishPolygon').disabled = (polygon?.points.length || 0) < 3;
  $('rpSave').disabled = !!polygon || !!st.drag || st.saving;
  for (const id of ['rpToolView', 'rpToolPart', 'rpKind', 'rpViewType', 'rpClear']) $(id).disabled = !!polygon || st.saving;
  $('rpLabel').disabled = !!polygon?.label || st.saving;
  $('rpToolPolygon').disabled = st.saving;
  $('rpSel').textContent = !item ? '' : s.type === 'view' ? `Ansicht ${item.id}` : `Teil ${item.label} in ${item.view}`;
  if (!st.tool && item && s.type === 'part') $('rpLabel').value = item.label;
  if (!st.tool && item && s.type === 'view') $('rpViewType').value = item.view;
}

const norm = ([a, b, c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];

function at(e) {
  const r = svg.getBoundingClientRect();
  return [Math.max(0, Math.min(st.w, (e.clientX - r.left) * st.w / r.width)),
    Math.max(0, Math.min(st.h, (e.clientY - r.top) * st.h / r.height))];
}

function viewAt([x, y]) {  // the smallest view box around a point
  let best = null;
  for (const v of st.views) {
    const [x0, y0, x1, y1] = v.box;
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && (!best || (x1 - x0) * (y1 - y0) < (best.box[2] - best.box[0]) * (best.box[3] - best.box[1]))) best = v;
  }
  return best;
}

function startPolygon(replace = null) {
  if (st.poly) { cancelPolygon(); return; }
  const part = replace == null ? null : st.parts[replace];
  const view = part ? st.views.find(v => v.id === part.view) :
    st.sel?.type === 'view' ? st.views[st.sel.i] : null;
  if (!st.views.length || (part && !view)) { status('Mindestens eine Ansicht ziehen.'); return; }
  setTool('polygon');
  st.poly = { points: [], view, label: part?.label || null, replace };
  polygonHint();
  draw();
}

function polygonHint() {
  status(st.poly.view ? `Polygon in ${st.poly.view.id}: Startpunkt oder Enter schließt. Esc bricht ab.` :
    'Ersten Eckpunkt in die gewünschte Ansicht setzen. Esc bricht ab.');
}

function cancelPolygon() {
  st.poly = null;
  setTool(null);
  status(st.dirty ? 'Geändert, noch nicht gespeichert.' : 'Polygon abgebrochen.');
  draw();
}

function finishPolygon() {
  const { points, view, label, replace } = st.poly;
  if (!validPolygon(points)) {
    status('Mindestens drei Eckpunkte ohne Kreuzung oder überlappende Kanten setzen.');
    return;
  }
  const item = { view: view.id, label, points, box: polygonBox(points) };
  const i = replace ?? st.parts.length;
  st.parts[i] = item;
  st.sel = { type: 'part', i };
  st.poly = null;
  setTool(null);
  dirty();
  draw();
}

function placePolygon(e) {
  const draft = st.poly, p = polygonCursor(svg, e);
  if (!p) return;
  const view = draft.view || viewAt(p);
  if (!view || !inBox(p, view.box)) { status('Eckpunkte müssen in derselben Ansicht liegen.'); return; }
  if (draft.points.length >= 3 && nearStart(svg, e, draft.points)) { finishPolygon(); return; }
  const label = draft.label || $('rpLabel').value.trim();
  if (!label) { status('Erst einen Teilnamen eingeben (z. B. hand_L).'); return; }
  if (!appendCorner(draft.points, p)) return;
  Object.assign(draft, { view, label, cursor: null });
  polygonHint();
  draw();
}

svg.addEventListener('pointerdown', (e) => {
  if (!st || st.saving || !e.isPrimary || e.button !== 0) return;
  if (st.poly) { svg.focus({ preventScroll: true }); placePolygon(e); return; }
  const p = at(e);
  const d = e.target.dataset || {};
  try { svg.setPointerCapture(e.pointerId); } catch { /* a pointer the browser does not track */ }
  if (st.tool) {
    st.drag = { draft: [p[0], p[1], p[0], p[1]] };
    return;
  }
  if (d.type) {
    st.sel = { type: d.type, i: Number(d.i) };
    const item = d.type === 'view' ? st.views[d.i] : st.parts[d.i];
    if (d.vertex != null) {
      const view = st.views.find(v => v.id === item.view);
      if (view) st.drag = { item, view, vertex: Number(d.vertex), points0: item.points, box0: item.box };
    } else if (!item.points) st.drag = { item, start: p, box0: [...item.box], corner: d.corner || null };
  } else {
    st.sel = null;
  }
  draw();
});

svg.addEventListener('pointermove', (e) => {
  if (st?.poly?.points.length) {
    const p = polygonCursor(svg, e);
    st.poly.cursor = p && inBox(p, st.poly.view.box) ? p : null;
    draw();
    return;
  }
  const g = st?.drag;
  if (!g) return;
  if (g.vertex != null) {
    const p = polygonCursor(svg, e);
    if (!p || !inBox(p, g.view.box)) return;
    const points = g.points0.map((q, i) => i === g.vertex ? p.map(Math.round) : q);
    if (!validPolygon(points)) return;
    g.moved = points[g.vertex].some((x, i) => x !== g.points0[g.vertex][i]);
    g.item.points = points;
    g.item.box = polygonBox(points);
    draw();
    return;
  }
  const p = at(e);
  if (g.draft) { g.draft[2] = p[0]; g.draft[3] = p[1]; draw(); return; }
  const dx = p[0] - g.start[0]; const dy = p[1] - g.start[1];
  const b = [...g.box0];
  if (!g.corner) { b[0] += dx; b[2] += dx; b[1] += dy; b[3] += dy; } else {
    if (g.corner.includes('w')) b[0] += dx; else b[2] += dx;
    if (g.corner.includes('n')) b[1] += dy; else b[3] += dy;
  }
  g.item.box = norm(b).map(Math.round);
  g.moved = true;
  draw();
});

svg.addEventListener('pointerup', () => {
  const g = st?.drag;
  if (!g) return;
  st.drag = null;
  if (g.draft) {
    const box = norm(g.draft).map(Math.round);
    if (box[2] - box[0] > 3 && box[3] - box[1] > 3) addBox(box);
  } else if (g.moved) dirty();
  draw();
});

svg.addEventListener('pointerleave', () => {
  if (st?.poly?.cursor) { st.poly.cursor = null; draw(); }
});
svg.addEventListener('pointercancel', cancelDrag);
function cancelDrag() {
  const g = st?.drag;
  if (!g) return;
  if (g.item) g.item.box = g.box0;
  if (g.points0) g.item.points = g.points0;
  st.drag = null;
  draw();
}

function addBox(box) {
  if (st.tool === 'view') {
    const kind = $('rpViewType').value;
    let n = st.views.length + 1;
    while (st.views.some((v) => v.id === `v${n}`)) n++;
    st.views.push({ id: `v${n}`, view: kind, box, kind: st.kind });
    st.sel = { type: 'view', i: st.views.length - 1 };
  } else {
    const label = $('rpLabel').value.trim();
    const v = viewAt([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]);
    if (!label) { status('Erst einen Teilnamen eingeben (z. B. hand_L).'); return; }
    if (!v) { status('Ein Teil muss in einer Ansicht liegen: erst eine Ansicht ziehen.'); return; }
    st.parts.push({ view: v.id, label, box, points: null });
    st.sel = { type: 'part', i: st.parts.length - 1 };
  }
  setTool(null);
  dirty();
}

function dirty() {
  st.dirty = true;
  status('Geändert, noch nicht gespeichert.');
}

function setTool(tool) {
  st.tool = st.tool === tool ? null : tool;
  $('rpToolView').classList.toggle('on', st.tool === 'view');
  $('rpToolPart').classList.toggle('on', st.tool === 'part');
  $('rpToolPolygon').classList.toggle('on', st.tool === 'polygon');
  $('rpToolPolygon').setAttribute('aria-pressed', String(st.tool === 'polygon'));
  svg.classList.toggle('drawing', !!st.tool);
  if (st.tool && st.tool !== 'polygon') status(st.tool === 'view' ? 'Kasten um eine ganze Figur oder ein Feld ziehen.' : 'Kasten um das Teil ziehen.');
}

function deleteSel() {
  const s = st?.sel;
  if (!s) return;
  if (s.type === 'view') {
    const id = st.views[s.i].id;
    st.views.splice(s.i, 1);
    st.parts = st.parts.filter((p) => p.view !== id);
  } else st.parts.splice(s.i, 1);
  st.sel = null;
  dirty();
  draw();
}

async function save() {
  if (st.poly || st.drag || st.saving) return;
  if (!st.views.length) { status('Mindestens eine Ansicht ziehen.'); return; }
  st.saving = true;
  draw();
  status('Suche die Umrisse im Bild …');
  try {
    const res = await api(`/api/references/${st.rid}/parts`, { method: 'POST', body: JSON.stringify({
      kind: st.kind, views: st.views, parts: st.parts.map((p) => (p.points ? p : { view: p.view, label: p.label, box: p.box })) }) });
    st.legend = res.legend || {};
    st.dirty = false;
    warnings(res.warnings || []);
    status(`Gespeichert: ${res.parts.length} Teile in ${res.views.length} Ansichten${res.warnings?.length ? ', siehe Hinweise' : ''}.`);
    showTint(true);
    draw();
    refresh().catch(() => {});
  } catch (err) { showError(err.message); status(''); } finally { st.saving = false; draw(); }
}

$('rpToolView').addEventListener('click', () => setTool('view'));
$('rpToolPart').addEventListener('click', () => setTool('part'));
$('rpToolPolygon').addEventListener('click', () => startPolygon());
$('rpReplaceBox').addEventListener('click', () => startPolygon(st.sel.i));
$('rpFinishPolygon').addEventListener('click', finishPolygon);
$('rpDel').addEventListener('click', deleteSel);
$('rpSave').addEventListener('click', save);
$('rpTint').addEventListener('change', () => { $('rpOver').hidden = !$('rpTint').checked; });
$('rpKind').addEventListener('change', () => { st.kind = $('rpKind').value; fillLabels(); for (const v of st.views) v.kind = st.kind; dirty(); });
$('rpLabel').addEventListener('change', () => {
  const s = st?.sel;
  if (!st.tool && s?.type === 'part' && $('rpLabel').value.trim()) { st.parts[s.i].label = $('rpLabel').value.trim(); dirty(); draw(); }
});
$('rpViewType').addEventListener('change', () => {
  const s = st?.sel;
  if (!st.tool && s?.type === 'view') { st.views[s.i].view = $('rpViewType').value; dirty(); draw(); }
});
$('rpClear').addEventListener('click', async () => {
  if (!confirm('Alle markierten Teile dieser Referenz entfernen?')) return;
  try {
    await api(`/api/references/${st.rid}/parts`, { method: 'POST', body: JSON.stringify({ clear: true }) });
    st.views = []; st.parts = []; st.sel = null; st.legend = {};
    showTint(false); warnings([]); status('Entfernt.'); draw(); refresh().catch(() => {});
  } catch (err) { showError(err.message); }
});
$('rpClose').addEventListener('click', () => {
  if (st?.saving || (st?.dirty && !confirm('Änderungen verwerfen?'))) return;
  dlg.close();
});
dlg.addEventListener('cancel', e => {
  if (st?.poly) { e.preventDefault(); cancelPolygon(); }
  else if (st?.saving || (st?.dirty && !confirm('Änderungen verwerfen?'))) e.preventDefault();
});
dlg.addEventListener('keydown', e => {
  if (e.key === 'Escape' && st?.drag) { e.preventDefault(); cancelDrag(); return; }
  if (st?.poly && e.key === 'Escape') { e.preventDefault(); cancelPolygon(); return; }
  if (e.target.closest('input, select') || st?.saving) return;
  if (st?.poly) {
    if (e.key === 'Enter' && st.poly.points.length) { e.preventDefault(); finishPolygon(); }
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); }
  if (e.key === 'Escape' && st?.tool) { e.preventDefault(); setTool(st.tool); }
});
