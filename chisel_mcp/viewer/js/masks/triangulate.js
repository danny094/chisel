// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- splitting a face of more than four corners into triangles exactly as Blender does for the mask objects
// (mesh tessellation: the face projected along its Newell normal (ortho_basis_v3v3_v3), then
// BLI_polyfill_calc with coords_sign 1: ear clipping that sweeps back and forth, first only strictly convex ears,
// then flat ones). Blender's split decides how a bent face looks; tests/mask_parity_test.py checks it.
// Input in Blender's coordinates (the viewer's are turned: x, -z, y).

// Blender works in single precision (float32), one rounding per operation; near-straight runs of points (cut points
// on an edge) are concave, flat or convex depending on those roundings, which picks a different ear. So every step
// below is rounded the same way (Math.fround), in Blender's order of operations.
const f = Math.fround;
const CONCAVE = -1; const TANGENTIAL = 0; const CONVEX = 1;
const sign = (a, b, c) => {  // span_tri_v2_sign
  const d2x = f(b[0] - a[0]); const d2y = f(b[1] - a[1]); const d3x = f(c[0] - a[0]); const d3y = f(c[1] - a[1]);
  const v = f(f(d2x * d3y) - f(d3x * d2y));
  return v === 0 ? TANGENTIAL : v > 0 ? CONVEX : CONCAVE;
};

function project(P) {  // face_normal_calc (Newell, from the last corner on) + the 2D basis around the normal
  const V = P.map((v) => v.map(f));
  const n = [0, 0, 0];
  let a = V[V.length - 1];
  for (const b of V) {
    n[0] = f(n[0] + f(f(a[1] - b[1]) * f(a[2] + b[2])));
    n[1] = f(n[1] + f(f(a[2] - b[2]) * f(a[0] + b[0])));
    n[2] = f(n[2] + f(f(a[0] - b[0]) * f(a[1] + b[1])));
    a = b;
  }
  const dot = f(f(f(n[0] * n[0]) + f(n[1] * n[1])) + f(n[2] * n[2]));
  let m;
  // the normal itself (not negated): checked against Blender's own triangles by tests/mask_parity_test.py
  if (dot > 1e-35) { const k = f(1 / f(Math.sqrt(dot))); m = n.map((x) => f(x * k)); } else m = [0, 0, 1];
  let n1; let n2;
  const len2 = f(f(m[0] * m[0]) + f(m[1] * m[1]));
  if (len2 > 1.1920929e-7) {  // ortho_basis_v3v3_v3
    const d = f(1 / f(Math.sqrt(len2)));
    n1 = [f(m[1] * d), f(-f(m[0] * d)), 0];
    n2 = [f(-f(m[2] * n1[1])), f(m[2] * n1[0]), f(f(m[0] * n1[1]) - f(m[1] * n1[0]))];
  } else {
    n1 = [m[2] < 0 ? -1 : 1, 0, 0];
    n2 = [0, 1, 0];
  }
  const dot3 = (r, v) => f(f(f(r[0] * v[0]) + f(r[1] * v[1])) + f(r[2] * v[2]));  // mul_v2_m3v3
  return V.map((v) => [dot3(n1, v), dot3(n2, v)]);
}

// A vertex connection must stay inside the face in the same projection used
// for its fill. A midpoint test alone misses excursions through a concave rim.
export function interiorDiagonal(points, lo, hi) {
  const p=project(points), n=p.length;
  const a=p[lo], b=p[hi];
  if (!p.every(v=>v.every(Number.isFinite)) || new Set(p.map(v=>v.join(','))).size!==n) return false;
  const orient=(u,v,w)=>(v[0]-u[0])*(w[1]-u[1])-(v[1]-u[1])*(w[0]-u[0]);
  const span=Math.max(...p.map(v=>Math.hypot(v[0]-a[0],v[1]-a[1])));
  const eps=span*span*1e-10;
  const side=(u,v,w)=>{ const s=orient(u,v,w); return Math.abs(s)<=eps ? 0 : Math.sign(s); };
  const overlaps=(u,v,w)=>w.every((x,k)=>x>=Math.min(u[k],v[k]) && x<=Math.max(u[k],v[k]));
  function meet(u,v,w,z) {
    const s=side(u,v,w), t=side(u,v,z), r=side(w,z,u), q=side(w,z,v);
    return (s*t<0 && r*q<0) || (!s && overlaps(u,v,w)) || (!t && overlaps(u,v,z)) ||
      (!r && overlaps(w,z,u)) || (!q && overlaps(w,z,v));
  }
  // Both child loops must retain the winding of the parent. Reject a chord
  // along existing edges, through a third vertex, or across a boundary.
  let left=0, right=0;
  for (let i=0;i<n;i++) {
    const j=(i+1)%n, u=p[i], v=p[j];
    if (i>=lo && i<hi) left+=orient(a,u,v); else right+=orient(a,u,v);
    if (i!==lo && i!==hi && !side(a,b,u) && overlaps(a,b,u)) return false;
    if (u!==a && u!==b && v!==a && v!==b && meet(a,b,u,v)) return false;
    for (let k=i+1;k<n;k++) {
      const l=(k+1)%n;
      if (k!==j && l!==i && meet(u,v,p[k],p[l])) return false;
    }
  }
  return Math.abs(left)>eps && Math.abs(right)>eps && Math.sign(left)===Math.sign(right);
}

/** P: the corners in Blender's coordinates, in face order. Returns triangles as index triples into P. */
export function blenderPolyfill(P) {
  const co = project(P);
  const n = co.length;
  const pts = co.map((_, i) => ({ i, sign: 0, prev: null, next: null }));
  pts.forEach((p, i) => { p.next = pts[(i + 1) % n]; p.prev = pts[(i - 1 + n) % n]; });
  const calc = (p) => { p.sign = sign(co[p.prev.i], co[p.i], co[p.next.i]); };
  let count = n; let concave = 0;
  for (const p of pts) { calc(p); if (p.sign !== CONVEX) concave++; }
  const tipOk = (tip, accept) => {
    if (concave === 0) return true;  // fast path: no point can lie inside
    if (tip.sign !== accept) return false;
    const v1 = co[tip.prev.i]; const v2 = co[tip.i]; const v3 = co[tip.next.i];
    for (let c = tip.next.next; c !== tip.prev; c = c.next) {
      if (c.sign === CONVEX) continue;
      const v = co[c.i];
      if (sign(v3, v1, v) !== CONCAVE && sign(v1, v2, v) !== CONCAVE && sign(v2, v3, v) !== CONCAVE) return false;
    }
    return true;
  };
  const find = (init, reverse) => {
    for (let accept = CONVEX; accept >= TANGENTIAL; accept--) {
      let e = init;
      for (let k = 0; k < count; k++) { if (tipOk(e, accept)) return e; e = reverse ? e.prev : e.next; }
    }
    let e = init;  // nothing is an ear (a degenerate face): the first point that is not concave
    for (let k = 0; k < count; k++) { if (e.sign !== CONCAVE) return e; e = e.next; }
    return e;
  };
  const out = [];
  let head = pts[0];  // pf->indices: moves on when its point is clipped; the last triangle starts there
  let init = pts[0]; let reverse = false;
  while (count > 3) {
    const ear = find(init, reverse);
    if (ear.sign !== CONVEX) concave--;
    const prev = ear.prev; const next = ear.next;
    out.push([prev.i, ear.i, next.i]);
    if (ear === head) head = next;
    prev.next = next; next.prev = prev; count--;
    for (const p of [prev, next]) {
      if (p.sign === CONVEX) continue;
      calc(p);
      if (p.sign === CONVEX) concave--;
    }
    init = reverse ? prev.prev : next.next;
    if (init.sign !== CONVEX) { init = reverse ? init.prev : init.next; reverse = !reverse; }
  }
  out.push([head.i, head.next.i, head.next.next.i]);
  return out;
}
