// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- bevel, part 1: what happens around ONE point of the bevelled edges. The faces around the point (its fan) are
// split by the chosen edges into sectors; each sector that borders a chosen edge gets its own copy of the point:
// - one free edge in the sector (a quad grid): the copy slides along that edge by the width
// - no free edge (the chosen edges meet in one face's corner): the copy moves into that face along the bisector
// - several free edges (the end of a chosen path): one copy on the first and one on the last free edge, and the
//   point itself moves forward along the middle edge; the rows of the strip run together in it (a fan of
//   triangles, like Blender)
// bevel.js builds the strips between the copies.

import { atLength, formPath } from './formpath.js';

function fanOf(m, v, faceIdx) {  // the faces around v in order, with the edge (its far end) before and after each
  const cs = faceIdx.map((fi) => {
    const f = m.faces[fi]; const k = f.indexOf(v);
    return { fi, prev: f[(k - 1 + f.length) % f.length], next: f[(k + 1) % f.length] };
  });
  const start = cs.find((c) => !cs.some((d) => d.next === c.prev)) || cs[0];
  const faces = [start]; const used = new Set([start.fi]);
  for (;;) {
    const cur = faces[faces.length - 1];
    const nx = cs.find((d) => !used.has(d.fi) && d.prev === cur.next);
    if (!nx) break;
    faces.push(nx); used.add(nx.fi);
  }
  if (faces.length !== cs.length) return null;  // not one simple fan (3+ faces on an edge): leave it
  const edges = [faces[0].prev, ...faces.map((c) => c.next)];
  return { faces, edges, closed: edges[0] === edges[edges.length - 1] };
}

function sectorsOf(fan, isSel) {
  let { faces, edges } = fan;
  if (fan.closed) {  // start at a chosen edge
    const r = edges.slice(0, -1).findIndex(isSel);
    const E = edges.slice(0, -1);
    edges = [...E.slice(r), ...E.slice(0, r)]; edges.push(edges[0]);
    faces = [...faces.slice(r), ...faces.slice(0, r)];
  }
  const out = [];
  let cur = { a: isSel(edges[0]) ? edges[0] : null, b: null, faces: [], inner: isSel(edges[0]) ? [] : [edges[0]] };
  faces.forEach((c, i) => {
    cur.faces.push(c);
    const e = edges[i + 1];
    const last = i === faces.length - 1;
    if (isSel(e)) {
      cur.b = e; out.push(cur);
      cur = { a: e, b: null, faces: [], inner: [] };
    } else {
      cur.inner.push(e);
      if (last) out.push(cur);
    }
  });
  return out;
}

// Like Blender's "Offset": the width is the distance from the bevelled edge, measured square to it, so the new
// lines run parallel to it. A copy slides along its side edge as far as that needs (further when the side edge is
// slanted), never past 45 % of the side edge: lim.w collects the largest width every copy allows, and the caller
// bevels with no more than that, all copies alike (Blender's "Clamp Overlap"), so the lines stay straight.
function along(m, vn, v, x, sel, w, lim, proj) {
  const side = m.v[x].clone().sub(m.v[v]);
  const path = formPath(m.v[v], m.v[x], vn[v], vn[x], proj);  // measured on the form, not through the air
  const len = path.total || 1e-9;
  let sin = 1;
  if (sel != null) {
    const e = m.v[sel].clone().sub(m.v[v]);
    sin = Math.max(0.2, side.clone().cross(e).length() / ((side.length() || 1e-9) * (e.length() || 1e-9)));
  }
  lim.w = Math.min(lim.w, 0.45 * len * sin);
  return atLength(path, Math.min(w / sin, 0.45 * len));
}

// The end of a path on the border of the net (one chosen edge, the faces around v do not close): the border splits
// the faces in two, but Blender still treats them as one end: a copy on the edge next to the chosen one on each
// side, and the point itself moves along an edge in between (on a roof corner: the border edge); the rows run
// together there. With nothing in between (a plain border point) the two copies just slide along the border: no fan.
function borderEnd(m, v, fan, isSel, w, add, vn, lim, proj, op, side) {
  if (fan.closed) return false;
  const { faces, edges } = fan;
  const sel = edges.map((e, i) => i).filter((i) => isSel(edges[i]));
  if (sel.length !== 1) return false;
  const k = sel[0];
  if (k === 0 || k === edges.length - 1) return false;
  const after = edges[k + 1]; const before = edges[k - 1];
  const rest = [...edges.slice(k + 2), ...edges.slice(0, Math.max(0, k - 1))];
  if (!rest.length) return false;
  const p1 = add(...along(m, vn, v, after, edges[k], w, lim, proj));
  const p2 = add(...along(m, vn, v, before, edges[k], w, lim, proj));
  const end = add(...along(m, vn, v, rest[Math.floor(rest.length / 2)], null, w, lim, proj));
  faces.forEach((c, i) => {
    const p = i === k ? p1 : i === k - 1 ? p2 : end;
    const o = op(c.fi);
    o.replace = p;
    if (i !== k && c.prev === after) o.before = p1;
    if (i !== k - 1 && c.next === before) o.after = p2;
    side.set(c.fi, { p, sector: 0, end });
  });
  return true;
}

function sectorAngle(m, v, faces) {
  return faces.reduce((sum, c) => {
    const prev = m.v[c.prev].clone().sub(m.v[v]);
    const next = m.v[c.next].clone().sub(m.v[v]);
    return sum + prev.angleTo(next);
  }, 0);
}

/** For point v: per face the corner change, and per adjacent face the copy of v it uses (plus, at the end of a path,
 * the point the rows run together in). vn: the net's normals; add(p, n) makes a point and returns its index.
 * lim: { w } collects the largest width all copies allow; proj(p, n) lays a point onto the form. Null when v cannot be
 * bevelled. */
export function bevelPoint(m, v, faceIdx, isSelEdge, w, add, vn, lim, proj) {
  const fan = fanOf(m, v, faceIdx);
  if (!fan) return null;
  const isSel = (x) => isSelEdge(v, x);
  const ops = new Map();  // face -> { replace, before, after }
  const side = new Map();  // face -> { p: copy of v in that face, sector, end }
  const op = (fi) => { if (!ops.has(fi)) ops.set(fi, {}); return ops.get(fi); };
  if (borderEnd(m, v, fan, isSel, w, add, vn, lim, proj, op, side)) return { ops, side };
  const sectors = sectorsOf(fan, isSel);
  const regularQuadBend = fan.closed && fan.faces.length === 4 && sectors.length === 2
    && sectors.some(s => s.inner.length === 0) && fan.faces.every(c => m.faces[c.fi].length === 4);
  // At the lip of a recess the shorter side can include the wall edge. The
  // three faces on the outside still need one shared miter, even with a triangle.
  const twoSidedBend = fan.closed && sectors.length === 2 && sectors.some(s => s.inner.length <= 1);
  sectors.forEach((s, si) => {
    if (s.a == null && s.b == null) return;
    const fs = s.faces;
    const n = s.inner.length;
    if (n === 2 && (regularQuadBend || (twoSidedBend && sectorAngle(m, v, fs) > Math.PI + 1e-6))) {
      // Extend both outer offsets into the opposite quad. Every face in this sector
      // uses this same corner, so the two strips reuse one cross-section in bevel.js.
      const [a] = along(m, vn, v, s.inner[0], s.a, w, lim, proj);
      const [b] = along(m, vn, v, s.inner[1], s.b, w, lim, proj);
      const p = add(a.clone().add(b).sub(m.v[v]), vn[v]);
      for (const c of fs) { op(c.fi).replace = p; side.set(c.fi, { p, sector: si }); }
    } else if (n === 1) {  // a quad grid: slide along the one side edge
      const p = add(...along(m, vn, v, s.inner[0], s.a ?? s.b, w, lim, proj));
      for (const c of fs) { op(c.fi).replace = p; side.set(c.fi, { p, sector: si }); }
    } else if (n === 0) {  // two chosen edges in one face's corner: into the face along the bisector
      const c = fs[0];
      const a = m.v[c.prev].clone().sub(m.v[v]); const b = m.v[c.next].clone().sub(m.v[v]);
      const sinh = Math.max(Math.sin(a.angleTo(b) / 2), 0.2);
      const reach = 0.45 * Math.min(a.length(), b.length());
      lim.w = Math.min(lim.w, reach * sinh);
      const dir = a.normalize().add(b.normalize()).normalize();
      const p = add(m.v[v].clone().addScaledVector(dir, Math.min(w / sinh, reach)), vn[v]);
      op(c.fi).replace = p; side.set(c.fi, { p, sector: si });
    } else {
      // the end of a path (or a bend's outer side): copies on the first and last side edge; like Blender the old
      // point moves forward along the middle edge by the width and the rows of the strip run together there
      const end = s.a != null && s.b != null && n >= 3 ? add(...along(m, vn, v, s.inner[Math.floor(n / 2)], null, w, lim, proj)) : v;
      for (const c of fs) { if (end !== v) op(c.fi).replace = end; side.set(c.fi, { p: end, sector: si, end }); }
      if (s.a != null) {
        const x = s.inner[0]; const p = add(...along(m, vn, v, x, s.a, w, lim, proj));
        op(fs[0].fi).replace = p; side.set(fs[0].fi, { p, sector: si, end });
        const g = fs.find((c) => c.prev === x);
        if (g) op(g.fi).before = p;
      }
      if (s.b != null) {
        const x = s.inner[n - 1]; const p = add(...along(m, vn, v, x, s.b, w, lim, proj));
        const l = fs[fs.length - 1];
        op(l.fi).replace = p; side.set(l.fi, { p, sector: si, end });
        const g = fs.find((c) => c.next === x);
        if (g) op(g.fi).after = p;
      }
    }
  });
  return { ops, side };
}
