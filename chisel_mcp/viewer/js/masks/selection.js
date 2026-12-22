// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { mk } from '../scene.js';
import { endpoints, pathsFrom, topology } from './selectpath.js';

// The selected IDs are authoritative. selPts remains the vertex union for existing edit commands.
let current = null;
export const pathGesture = e => (e.ctrlKey || e.metaKey) && !e.altKey;
const stamp = m => JSON.stringify([m.v.length, m.faces, m.wires || []]);

export function clearElements() {
  current = null;
  mk.pathPreview = null;
}

export function selectionFor(m) {
  if (!current) return null;
  const { mask, mode, signature, vertices, union } = current;
  if (mask !== m || mode !== mk.selMode || signature !== stamp(m)) {
    if (mk.selPts === union) mk.selPts.clear();
    clearElements();
  } else if (mk.selPts !== union || mk.selPts.size !== vertices.size || [...vertices].some(i => !mk.selPts.has(i))) {
    // A legacy vertex command changed the working set. Its points remain available to transform.
    clearElements();
  }
  return current;
}

export function setElements(m, ids, anchor = null, loose = new Set()) {
  const mode = mk.selMode;
  const scope = m.isolation;
  const selected = new Set(scope ? [...ids].filter(i => scope[mode].has(i)) : ids);
  if (scope && !selected.has(anchor)) anchor = null;
  if (scope) loose = new Set([...loose].filter(i => scope.v.has(i)));
  // Endpoints covered by explicit selections are no longer loose points.
  loose = new Set(loose);
  const vertices = new Set(loose);
  const corners = id => mode === 'v' ? [id] : mode === 'e' ? endpoints(id) : m.faces[id];
  for (const id of selected) for (const i of corners(id)) { vertices.add(i); loose.delete(i); }
  mk.selPts = new Set(vertices);
  current = { mask: m, mode, signature: stamp(m), selected, anchor, loose, vertices, union: mk.selPts, route: null };
  mk.pathPreview = null;
}

export function toggleElement(m, id, add) {
  const prev = selectionFor(m);
  const selected = new Set(add ? prev?.selected : []);
  const loose = new Set(add ? prev?.loose || mk.selPts : []);
  const remove = selected.has(id) || (mk.selMode === 'v' && loose.has(id));
  if (remove) {
    selected.delete(id);
    loose.delete(id);
  } else selected.add(id);
  setElements(m, selected, remove ? (prev?.anchor === id ? null : prev?.anchor) : id, loose);
}

export function pathTo(m, id) {
  const selection = selectionFor(m);
  if (selection?.anchor == null || id == null) return null;
  selection.route ||= pathsFrom(topology(m.v.length, m.isolation ? m.faces.map((f,i) => m.isolation.f.has(i) ? f : []) : m.faces, selection.mode), selection.anchor);
  return selection.route(id);
}
