// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- triangles in a quad net come in pairs: two of them, even far apart, can become quads. One triangle walks
// face by face through the quads towards its partner: the triangle and the quad beyond it form a pentagon, which is
// split again into a quad and a triangle that now sits on the far side (the better shaped of the two ways). When the
// two triangles touch, they are one quad. No point moves, only the edges between them. A seam where one side has a
// point more leaves such triangles ("Nähte angleichen"); this removes them in pairs. In a mirrored mask partners are
// looked for on the same side first, so both halves change alike.
import { addOnEdge } from './edit.js';
import { copyGroup } from './facegroups.js';
import { edgesOf } from './pick.js';
import { surfSnap } from './surface.js';
import { mk } from '../scene.js';

// how far a triangle may walk (quads it passes): a long walk leaves a zigzag of skewed quads across the net, which is
// worse than the triangle; beyond this it stays and is shown as a non-quad
const SHORT = 6;

const side = (m, f) => {
  const x = f.reduce((s, i) => s + m.v[i].x, 0) / f.length;
  const tol = mk.surface?.mid || 5e-4;
  return x > tol ? 1 : x < -tol ? -1 : 0;
};

function adjacency(m) {  // face -> [{ face, a, b }] across each inner edge
  const nb = m.faces.map(() => []);
  for (const [key, fs] of edgesOf(m)) {
    if (fs.length !== 2) continue;
    const [a, b] = key.split(',').map(Number);
    nb[fs[0]].push({ face: fs[1], a, b }); nb[fs[1]].push({ face: fs[0], a, b });
  }
  return nb;
}

// the shortest walk from triangle t through quads to another triangle (same side if asked), or null
function path(m, t, nb, sameSide, maxLen = SHORT) {
  const want = side(m, m.faces[t]);
  const prev = new Map([[t, -1]]);
  let front = [t];
  for (let depth = 0; depth < maxLen && front.length; depth++) {
    const next = [];
    for (const f of front) for (const { face } of nb[f]) {
      if (prev.has(face)) continue;
      prev.set(face, f);
      if (m.faces[face].length === 3) {
        if (sameSide && side(m, m.faces[face]) !== want) continue;
        const out = [face];
        for (let x = f; x !== -1; x = prev.get(x)) out.unshift(x);
        return out;
      }
      if (m.faces[face].length === 4) next.push(face);
    }
    front = next;
  }
  return null;
}

// faces A and B share an edge; their union as one polygon, in A's winding
function merge(A, B) {
  for (let i = 0; i < A.length; i++) {
    const x = A[i]; const y = A[(i + 1) % A.length];
    const j = B.indexOf(y);
    if (j < 0 || B[(j + 1) % B.length] !== x) continue;
    const a = []; for (let k = 0; k < A.length; k++) a.push(A[(i + 1 + k) % A.length]);  // y .. x
    const b = []; for (let k = 0; k < B.length; k++) b.push(B[(j + 1 + k) % B.length]);  // x .. y
    return [...a, ...b.slice(1, -1)];
  }
  return null;
}

function quadBadness(m, q) {  // how far its corners are from right angles (radians)
  let s = 0;
  for (let k = 0; k < 4; k++) {
    const p = m.v[q[k]]; const a = m.v[q[(k + 3) % 4]].clone().sub(p); const b = m.v[q[(k + 1) % 4]].clone().sub(p);
    s += Math.abs(a.angleTo(b) - Math.PI / 2);
  }
  return s;
}

// split pentagon P into a triangle on edge (p, q) and a quad
function splitAt(m, P, p, q) {
  const i = P.findIndex((x, k) => x === p && P[(k + 1) % 5] === q);
  if (i < 0) return null;
  const at = (k) => P[((i + k) % 5 + 5) % 5];
  const one = { tri: [at(0), at(1), at(2)], quad: [at(2), at(3), at(4), at(0)] };
  const two = { tri: [at(-1), at(0), at(1)], quad: [at(1), at(2), at(3), at(-1)] };
  return quadBadness(m, one.quad) <= quadBadness(m, two.quad) ? one : two;
}

function walk(m, route) {  // route: triangle, quads …, triangle (face indices)
  let t = route[0];
  for (let k = 1; k < route.length - 1; k++) {
    const q = route[k]; const next = route[k + 1];
    const P = merge(m.faces[t], m.faces[q]);
    if (!P || P.length !== 5) return false;
    // the edge the moved triangle must keep: the one quad q shares with the next face, in q's winding
    const Q = m.faces[q]; const N = new Set(m.faces[next]);
    let edge = null;
    for (let i = 0; i < 4; i++) if (N.has(Q[i]) && N.has(Q[(i + 1) % 4])) edge = [Q[i], Q[(i + 1) % 4]];
    if (!edge) return false;
    const s = splitAt(m, P, edge[0], edge[1]);
    if (!s) return false;
    m.faces[t] = copyGroup(m.faces[t], s.tri); m.faces[q] = copyGroup(m.faces[q], s.quad);
  }
  const last = route[route.length - 1];
  const quad = merge(m.faces[t], m.faces[last]);
  if (!quad || quad.length !== 4 || new Set(quad).size !== 4) return false;
  m.faces[t] = copyGroup(m.faces[t], quad);
  m.faces.splice(last, 1);
  return true;
}

/** pairs of triangles become quads; returns how many triangles went away */
export function removeTrianglePairs(m) {
  let removed = 0;
  for (const sameSide of [true, false]) {
    for (let guard = 0; guard < 500; guard++) {
      const nb = adjacency(m);
      let done = false;
      for (let t = 0; t < m.faces.length && !done; t++) {
        if (m.faces[t].length !== 3) continue;
        const route = path(m, t, nb, sameSide && m.mirror);
        if (!route) continue;
        const backup = m.faces.map((f) => copyGroup(f, f.slice()));
        if (walk(m, route)) { removed += 2; done = true; } else m.faces = backup;
      }
      if (!done) break;
    }
  }
  return removed;
}

// ---- a triangle without a partner (a piece of a mask whose border has an odd count) walks through the quads to a
// FREE border, one that touches no other mask (the lower edge of a brow), and becomes a quad there with one more
// point on that border. free(a, b) says whether border edge a-b is free.
function toBorder(m, t, nb, free, maxLen = SHORT) {
  const hit = (f) => {
    const F = m.faces[f];
    for (let i = 0; i < F.length; i++) {
      const a = F[i]; const b = F[(i + 1) % F.length];
      if (!nb[f].some((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a)) && free(a, b)) return [a, b];
    }
    return null;
  };
  const prev = new Map([[t, -1]]);
  let front = [t];
  for (let depth = 0; depth <= maxLen && front.length; depth++) {
    const next = [];
    for (const f of front) {
      const e = hit(f);
      if (e) { const route = []; for (let x = f; x !== -1; x = prev.get(x)) route.unshift(x); return { route, edge: e }; }
      for (const { face } of nb[f]) if (!prev.has(face) && m.faces[face].length === 4) { prev.set(face, f); next.push(face); }
    }
    front = next;
  }
  return null;
}

/** lone triangles become quads at a free border; returns the new points */
export function removeLoneTriangles(m, free) {
  const added = [];
  for (let guard = 0; guard < 200; guard++) {
    const nb = adjacency(m);
    let done = false;
    for (let t = 0; t < m.faces.length && !done; t++) {
      if (m.faces[t].length !== 3) continue;
      const found = toBorder(m, t, nb, free);
      if (!found) continue;
      const backup = m.faces.map((f) => f.slice());
      const { route, edge } = found;
      let ok = true;
      for (let k = 1; k < route.length && ok; k++) {
        const q = route[k];
        let e = edge;
        if (k < route.length - 1) {  // the edge q shares with the next face, in q's winding
          const Q = m.faces[q]; const N = new Set(m.faces[route[k + 1]]); e = null;
          for (let i = 0; i < 4; i++) if (N.has(Q[i]) && N.has(Q[(i + 1) % 4])) e = [Q[i], Q[(i + 1) % 4]];
        }
        const P = merge(m.faces[t], m.faces[q]);
        const sp = P && P.length === 5 && e ? splitAt(m, P, e[0], e[1]) : null;
        if (!sp) { ok = false; break; }
        m.faces[t] = sp.tri; m.faces[q] = sp.quad;
      }
      if (!ok || !m.faces[t].includes(edge[0]) || !m.faces[t].includes(edge[1])) { m.faces = backup; continue; }
      const mid = surfSnap(m.v[edge[0]].clone().lerp(m.v[edge[1]], 0.5)).p;
      added.push(addOnEdge(m, edge[0], edge[1], mid));
      done = true;
    }
    if (!done) break;
  }
  return added;
}
