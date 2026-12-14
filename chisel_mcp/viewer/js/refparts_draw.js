// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
const NS = 'http://www.w3.org/2000/svg';
const coords = points => points.map(q => q.join(',')).join(' ');

function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent.append(e);
  return e;
}

export function drawRefParts(svg, st, colour) {
  svg.replaceChildren();
  const unit = st.w / 600;  // strokes and text in screen-sized steps whatever the picture size
  st.views.forEach((v, i) => {
    const on = st.poly?.view === v || (st.sel?.type === 'view' && st.sel.i === i);
    const [x0, y0, x1, y1] = v.box;
    const r = el('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, class: 'rpview' + (on ? ' on' : ''),
      'stroke-width': unit * (on ? 2.5 : 1.2), 'stroke-dasharray': `${unit * 5} ${unit * 4}` }, svg);
    r.dataset.type = 'view'; r.dataset.i = i;
    const t = el('text', { x: x0 + unit * 3, y: y0 + unit * 11, 'font-size': unit * 10, class: 'rpvlabel' }, svg);
    t.textContent = `${v.id} · ${v.view}${v.part ? ' · ' + v.part : ''}`;
    t.dataset.type = 'view'; t.dataset.i = i;
    if (on) handles(svg, v.box, unit, 'view', i);
  });
  st.parts.forEach((p, i) => {
    const on = st.sel?.type === 'part' && st.sel.i === i;
    const c = colour(p.label);
    const [x0, y0, x1, y1] = p.box;
    const shape = p.points ? { points: coords(p.points) } : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    const r = el(p.points ? 'polygon' : 'rect', { ...shape, class: 'rppart' + (on ? ' on' : ''),
      stroke: c, 'stroke-width': unit * (on ? 2.5 : 1.2), ...(p.label === 'ignore' ? { 'stroke-dasharray': `${unit * 2} ${unit * 2}` } : {}) }, svg);
    r.dataset.type = 'part'; r.dataset.i = i;
    if (on || st.parts.length < 40) {
      const t = el('text', { x: x0 + unit * 2, y: y1 - unit * 3, 'font-size': unit * 8, fill: c, class: 'rpplabel' }, svg);
      t.textContent = p.label;
    }
    if (on && !p.points) handles(svg, p.box, unit, 'part', i);
  });
  const chosen = st.sel?.type === 'part' && st.parts[st.sel.i];
  if (chosen?.points && !st.tool) chosen.points.forEach(([x,y], vertex) => {
    const h = el('circle', { cx: x, cy: y, r: unit * 4.5, class: 'rpvertex', 'stroke-width': unit }, svg);
    Object.assign(h.dataset, { type: 'part', i: st.sel.i, vertex });
  });
  if (st.poly?.points.length) {
    const { points, cursor } = st.poly;
    const path = cursor ? [...points, cursor] : points;
    el('polyline', { points: coords(path), class: 'rppolygon-draft', 'stroke-width': unit * 1.5 }, svg);
    points.forEach(([x,y], i) => el('circle', {
      cx: x, cy: y, r: unit * (i ? 3 : 6), class: 'rpvertex rppolygon-draft-point',
    }, svg));
  }
  if (st.drag?.draft) {
    const [x0, y0, x1, y1] = norm(st.drag.draft);
    el('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, class: 'rpdraft', 'stroke-width': unit * 1.5 }, svg);
  }
}

function handles(svg, box, unit, type, i) {
  const [x0, y0, x1, y1] = box;
  [[x0, y0, 'nw'], [x1, y0, 'ne'], [x0, y1, 'sw'], [x1, y1, 'se']].forEach(([x, y, corner]) => {
    const h = el('rect', { x: x - unit * 4, y: y - unit * 4, width: unit * 8, height: unit * 8, class: 'rphandle' }, svg);
    Object.assign(h.dataset, { type, i, corner });
  });
}

const norm = ([a, b, c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
