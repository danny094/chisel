// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { toBlender, toThree } from '../scene.js';

// Shared endpoints reference the same Vector3. Smoothing and projection belong to the line.
export function fromServer(g, positions = new Map()) {
  const pts = g.points.map(({ p, smooth, node }) => {
    let position = positions.get(node);
    if (!position) {
      position = toThree(p);
      if (node) positions.set(node, position);
    }
    return { p: position, smooth: !!smooth, node };
  });
  return { color: '#F5B041', ...g, pts };
}

export function editedPoints(g, removed, inserted = null) {
  const kept = g.points.filter((_, i) => i !== removed);
  if (inserted !== null) kept.splice(inserted, 0, null);  // a new point: nothing saved for it yet
  return g.pts.map((q, i) => {
    const old = kept[i];
    if (!old) return { p: toBlender(q.p), smooth: !!q.smooth };
    // Preserve saved coordinates with more precision than the viewer's input.
    const p = q.p.equals(toThree(old.p)) ? old.p : toBlender(q.p);
    return { ...old, p, smooth: !!q.smooth };
  });
}

export function applyPositions(guides, guide, points) {
  guide.points = points;
  const positions = new Map();
  for (const q of points) if (q.node) positions.set(q.node, q.p);
  for (const other of guides) {
    if (other === guide) continue;
    other.points = other.points.map(q => positions.has(q.node) ? { ...q, p: positions.get(q.node) } : q);
  }
}
