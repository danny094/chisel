// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { groupIds } from './facegroups.js';
// ---- bevel modifiers of a mask, like Blender's Bevel modifier (limit method "Weight"): the cage stays sharp,
// m.modifiers names its edges ({type: 'bevel', edges: [[a, b]], width (m), segments, show}). Blender computes the
// rounding (bmesh.ops.bevel, /api/masks/bevel) for the preview, for "Anwenden" and for "Netz erzeugen" alike.
// Edits renumber the points: the edges follow their points by identity, like the form rules (ruletracking.js).
import { api } from '../core.js';
import { toThree } from '../scene.js';
import { ekey } from './state.js';
import { trackStraight } from './straightauto.js';
import { trackSmooth } from './smoothbind.js';

const base = new WeakMap();
const facesKey = (m) => JSON.stringify(m.faces);

/** remember the points as they are now (after loading, undo, saving) */
export function trackMods(m) { base.set(m, { verts: m.v.slice(), faces: facesKey(m) }); trackStraight(m); trackSmooth(m); }

function edgeSet(m) {
  const s = new Set();
  for (const f of m.faces) f.forEach((a, k) => s.add(ekey(a, f[(k + 1) % f.length])));
  return s;
}

/** bring the modifier edges up to date with the points; a split edge keeps its bevel on both halves */
export function reconcileMods(m) {
  const b = base.get(m);
  if (!m.modifiers?.length || !b || b.faces === facesKey(m)) { trackMods(m); return; }
  const at = new Map(m.v.map((p, i) => [p, i]));
  const old = new Set(b.verts);
  const edges = edgeSet(m);
  const nb = new Map();
  for (const k of edges) { const [x, y] = k.split(',').map(Number); (nb.get(x) || nb.set(x, []).get(x)).push(y); (nb.get(y) || nb.set(y, []).get(y)).push(x); }
  const path = (a, z) => {  // a -> new points only -> z (an edge with points inserted on it)
    for (const first of nb.get(a) || []) {
      const walk = [a];
      let prev = a; let cur = first;
      while (cur != null && cur !== z && !old.has(m.v[cur]) && walk.length < 64) {
        walk.push(cur);
        const next = (nb.get(cur) || []).filter((x) => x !== prev);
        if (next.length !== 1 && !next.includes(z)) { cur = null; break; }
        prev = cur; cur = next.includes(z) ? z : next[0];
      }
      if (cur === z) return [...walk, z];
    }
    return null;
  };
  for (const mod of m.modifiers) {
    const out = [];
    for (const [a0, b0] of mod.edges) {
      const a = at.get(b.verts[a0]); const z = at.get(b.verts[b0]);
      if (a == null || z == null) continue;  // a point of the edge is gone: so is its bevel
      if (edges.has(ekey(a, z))) { out.push([a, z]); continue; }
      const p = path(a, z);
      if (p) for (let k = 1; k < p.length; k++) out.push([p[k - 1], p[k]]);
    }
    const seen = new Set();
    mod.edges = out.filter(([x, y]) => { const k = ekey(x, y); if (seen.has(k)) return false; seen.add(k); return true; })
      .map(([x, y]) => (x < y ? [x, y] : [y, x]));
  }
  m.modifiers = m.modifiers.filter((mod) => mod.edges.length);
  trackMods(m);
}

// Use identical native parameters for evaluation and persistence.
const modifierBody = x => ({
  type: 'bevel', edges: x.edges, width: x.width, segments: x.segments,
  show: x.show !== false, miter_inner: x.miter_inner
});

/** the modifiers (and the "Gerade" box, straightpanel.js, and the binding "Glatt", smoothbind.js) as the server stores them */
export const modsBody = (m) => ({ space: !!m.space, straight: m.straight || null, smooth: m.smooth ? { mm: m.smooth.mm, iter: m.smooth.iter, points: m.smooth.points } : null, modifiers: (m.modifiers || []).map(modifierBody) });

const blender = (p) => [p.x, -p.z, p.y];
/** Blender bevels the cage: all visible modifiers (only = null) or one of them (Anwenden). Viewer coordinates. */
export async function bevelCage(m, mods = m.modifiers, only = null) {
  const body = { verts: m.v.map(blender), faces: m.faces, face_groups: groupIds(m), mir: m.mir, mirror: !!m.mirror,
    modifiers: mods.map(modifierBody),
    cut_verts: [...(m.cutVerts || [])], form_rules: m.form_rules || null, only };
  if (m.rigid?.some((r) => r >= 0)) {
    body.rigid = m.rigid.map((r) => (r == null ? -1 : r));
    body.planes = m.planes.map((q) => ({ o: blender(q.o), n: blender(q.n) }));
  }
  const r = await api('/api/masks/bevel', { method: 'POST', body: JSON.stringify(body) });
  return { ...r, v: r.verts.map((p) => toThree(p)) };
}

/** the modifier a set of edges (ekeys) belongs to: the first one holding any of them */
export function modOf(m, keys) {
  return (m.modifiers || []).findIndex((mod) => mod.edges.some(([a, b]) => keys.has(ekey(a, b))));
}
