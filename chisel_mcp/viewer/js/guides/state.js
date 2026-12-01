// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- guide lines (Full Mode): the data and the server calls. Lines are global per project, not tied to an origin.
// A point is { p: THREE.Vector3 (viewer world), smooth }; the server keeps Blender world coordinates.
// Which lines are hidden is a per-browser view setting, like the eyes of folders and masks.
import * as THREE from 'three';
import { api, hooks, showError, ui } from '../core.js';
import { maskGroup, toBlender, toThree } from '../scene.js';

export const gl = {
  list: [], sel: null, on: false,            // all lines, the selected one, the tool is active
  draft: null, hover: null, drag: null,      // a line being drawn, the cursor point on the surface, a point being moved
  opts: { mode: 'surface', mirror: true, color: '#F5B041' },  // options for new lines (head bar, properties)
  step: 15, axis: null,                      // Shift snaps the screen angle to this step; X/Y/Z lock a piece to an axis
  selPt: null, mouse: null,                  // the chosen point { gid, i } (G moves it, Entf deletes it), the last cursor
  off: new Set(), collapsed: false, reload: false,
  group: new THREE.Group(),
};
gl.group.renderOrder = 10;
maskGroup.add(gl.group);  // shown only in Full Mode, like the masks

const listeners = [];
export const onGuides = (fn) => listeners.push(fn);
export const emit = () => { for (const fn of listeners) fn(); };

export const guideById = (id) => gl.list.find((g) => g.id === id) || null;
const offKey = () => `chisel-guides-off:${ui.state?.project || ''}`;
const fromServer = (g) => ({ color: '#F5B041', ...g, pts: g.points.map((q) => ({ p: toThree(q.p), smooth: !!q.smooth })) });
const pointsOut = (pts) => pts.map((q) => ({ p: toBlender(q.p), smooth: !!q.smooth }));

export async function loadGuides() {
  if (gl.drag) { gl.reload = true; return; }  // never pull a point from under the cursor
  let list;
  try { list = (await api('/api/guides')).guides || []; } catch { return; }
  gl.list = list.map(fromServer);
  try { gl.off = new Set(JSON.parse(localStorage.getItem(offKey()) || '[]')); } catch { gl.off = new Set(); }
  if (gl.sel && !guideById(gl.sel)) gl.sel = null;
  emit();
}

function nextName() {
  const used = new Set(gl.list.map((g) => g.name));
  const base = window.chiselT ? window.chiselT('Linie') : 'Linie';  // "Line" in English, like new masks
  let n = gl.list.length + 1;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

let chain = Promise.resolve();  // one request after the other, so a fast second edit never overtakes the first
function queue(job) {
  chain = chain.then(job).catch((err) => showError(err.message));
  return chain;
}

export function createGuide(pts, closed) {
  const body = { name: nextName(), points: pointsOut(pts), closed, mode: gl.opts.mode, mirror: gl.opts.mirror, color: gl.opts.color };
  return queue(async () => {
    const g = fromServer(await api('/api/guides', { method: 'POST', body: JSON.stringify(body) }));
    gl.list.push(g);
    gl.sel = g.id;
    emit();
  });
}

export function saveGuide(g) {  // the points (and closed); callers redraw themselves
  const body = JSON.stringify({ points: pointsOut(g.pts), closed: g.closed });
  return queue(async () => {
    const res = await api(`/api/guides/${g.id}`, { method: 'POST', body });
    g.changed = res.changed;
    if (gl.reload) { gl.reload = false; loadGuides(); }
  });
}

// remove one point; a line keeps at least 2 points (3 when closed)
export function removePoint(g, i) {
  if (g.pts.length <= (g.closed ? 3 : 2)) return false;
  g.pts.splice(i, 1);
  gl.selPt = null;
  saveGuide(g);
  emit();
  return true;
}

export function patchGuide(g, changes) {
  return queue(async () => {
    const res = await api(`/api/guides/${g.id}`, { method: 'POST', body: JSON.stringify(changes) });
    Object.assign(g, { name: res.name, mirror: res.mirror, mode: res.mode, locked: res.locked, closed: res.closed, color: res.color || g.color });
  }).then(emit);  // also after a refusal: the old values show again
}

export function deleteGuide(id) {
  return queue(async () => {
    await api(`/api/guides/${id}`, { method: 'DELETE' });
    gl.list = gl.list.filter((g) => g.id !== id);
    if (gl.sel === id) gl.sel = null;
    emit();
  });
}

export function setOff(ids, off) {
  for (const id of ids) if (off) gl.off.add(id); else gl.off.delete(id);
  try { localStorage.setItem(offKey(), JSON.stringify([...gl.off])); } catch { /* storage blocked */ }
  emit();
}

hooks.guidesChanged = () => { if (ui.mode === 'full') loadGuides(); };
(hooks.mode ||= []).push((mode) => { if (mode === 'full') loadGuides(); });
