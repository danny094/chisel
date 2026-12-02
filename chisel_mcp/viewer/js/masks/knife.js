// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { dotMaterial } from './dots.js';
import { $ } from '../core.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { maskNormals, projectAlong } from './draw.js';
import { addOnEdge, hasEdge, pushHistory, restore, snapshot, splitFace } from './edit.js';
import { withPull } from './offset.js';
import { edgesOf, pickEdge, pickVertex, screenOf } from './pick.js';
import { saveMask } from './save.js';
import { skinEdge, skinPath } from './skinline.js';
import { ekey, maskById } from './state.js';
import { onMiddle, surfSnap, surfaceHit } from './surface.js';
import { key, maskGroup, mk } from '../scene.js';
import { connect } from '../state.js';

// ---- knife (Ctrl): a line through the net. Ctrl+click sets points of the line (on a point or an edge it snaps
// there, in a face it only steers), a drag adds one straight piece (not the hand's wobble); letting go of Ctrl (or Enter) cuts, Esc cancels.
// Wherever the line crosses an edge a point is added, and the points along the line are connected through the
// faces between them. A single Ctrl+click on an edge cuts the whole ring of quads across it (pure quads stay quads).
// Cuts are expressed as crossings ({a, b, t} on edge a->b or {v}) so the same cut can be repeated mirrored.
export function cutCrossings(m, seq) {  // knife nodes -> ordered crossings with the drawn net, in screen space
  const view = mk.views.get(m.id);
  const epoly = view?.userData.epoly;
  const vis = view?.userData.vis;
  if (!epoly || seq.length < 2) return [];
  const P = seq.map((n) => screenOf(n.p));
  const out = [];
  seq.forEach((n, k) => {
    if (n.v != null) out.push({ v: n.v, s: k });
    else if (n.edge) { const { a, b, t } = n.edge; out.push(t < 0.1 ? { v: a, s: k } : t > 0.9 ? { v: b, s: k } : { a, b, t, s: k }); }
  });
  for (const { a, b, line } of epoly.values()) {
    if (vis && !vis[a] && !vis[b]) continue;
    const L = line.map(screenOf);
    const nseg = L.length - 1;
    for (let k = 0; k < P.length - 1; k++) {
      const [px, py] = P[k]; const [qx, qy] = P[k + 1];
      for (let j = 0; j < nseg; j++) {
        const [ax, ay, az] = L[j]; const [bx, by, bz] = L[j + 1];
        if (az > 1 || bz > 1) continue;
        const rx = qx - px; const ry = qy - py; const sx = bx - ax; const sy = by - ay;
        const den = rx * sy - ry * sx;
        if (Math.abs(den) < 1e-9) continue;
        const u = ((ax - px) * sy - (ay - py) * sx) / den;  // along the knife segment
        const w = ((ax - px) * ry - (ay - py) * rx) / den;  // along the edge piece
        if (u < 0 || u > 1 || w < 0 || w > 1) continue;
        const t = (j + w) / nseg;
        out.push(t < 0.1 ? { v: a, s: k + u } : t > 0.9 ? { v: b, s: k + u } : { a, b, t, s: k + u });
      }
    }
  }
  out.sort((x, y) => x.s - y.s);
  const same = (x, y) => (x.v != null && x.v === y.v)
    || (x.v == null && y.v == null && ekey(x.a, x.b) === ekey(y.a, y.b) && Math.abs((x.a < x.b ? x.t : 1 - x.t) - (y.a < y.b ? y.t : 1 - y.t)) < 0.03);
  return out.filter((c, i) => i === 0 || !same(c, out[i - 1]));
}

// the ring of quads across edge a0-b0, cut at the same relative place. allowed (a Set of face indices) keeps the
// ring inside those faces, e.g. the marked ones; null = the whole ring, as far as it runs through quads.
export function ringCrossings(m, a0, b0, t0, allowed = null) {
  const edges = edgesOf(m);
  const walk = (a, b, t, fromFace) => {
    const res = [];
    let cur = { a, b, t }; let from = fromFace;
    const seen = new Set([ekey(a, b)]);
    for (;;) {
      const fi = (edges.get(ekey(cur.a, cur.b)) || []).find((x) => x !== from);
      if (fi == null || (allowed && !allowed.has(fi))) break;
      const f = m.faces[fi];
      if (f.length !== 4) break;  // a ring only runs through quads
      const p = f.indexOf(cur.a); const q = f.indexOf(cur.b);
      // opposite edge: the corners after b and after a, walking away from the current edge
      const dir = (q - p + 4) % 4 === 1 ? 1 : -1;
      const na = f[(p - dir + 4) % 4]; const nb = f[(q + dir + 4) % 4];
      const key = ekey(na, nb);
      if (seen.has(key)) { res.closed = true; break; }
      seen.add(key);
      cur = { a: na, b: nb, t: cur.t };
      res.push(cur);
      from = fi;
    }
    return res;
  };
  const faces = edges.get(ekey(a0, b0)) || [];
  const fwd = walk(a0, b0, t0, faces[1] ?? -1);
  if (fwd.closed) return { seq: [{ a: a0, b: b0, t: t0 }, ...fwd], closed: true };
  const back = faces.length > 1 ? walk(a0, b0, t0, faces[0]) : [];
  return { seq: [...back.reverse(), { a: a0, b: b0, t: t0 }, ...fwd], closed: false };
}

// a point at t along edge a-b, exactly where the edge is drawn: projected along the net's normal. The closest
// surface point to the straight line would land beside it on a curved forehead (the line runs under the skin).
export function edgePoint(m, a, b, t, norms = null) {
  const { vn, reach } = norms || maskNormals(m);
  return projectAlong(m.v[a].clone().lerp(m.v[b], t), vn[a].clone().lerp(vn[b], t), reach, 0);
}

// insert the crossings as points (several on one edge in order), connect neighbours through their faces, mirrored
export function applyCut(m, seqs, closed = false) {
  const norms = maskNormals(m);
  const all = [];
  const pairs = [];  // [original sequence, its mirrored copy]
  if (m.mirror) {  // the same cut on the other side, mapped through the mirror partners
    for (const [si, seq] of [...seqs].entries()) {
      const mirrored = [];
      let ok = true;
      for (const c of seq) {
        if (c.v != null) { mirrored.push({ v: m.mir[c.v] }); continue; }
        const ma = m.mir[c.a]; const mb = m.mir[c.b];
        if (ma === c.b && mb === c.a) { mirrored.push({ a: c.a, b: c.b, t: 0.5, mid: true }); c.t = 0.5; c.mid = true; continue; }
        if (ma === c.a && mb === c.b) { ok = false; break; }
        if (!hasEdge(m, ma, mb)) { ok = false; break; }
        mirrored.push({ a: ma, b: mb, t: c.t });
      }
      if (ok) { pairs.push([si, seqs.length]); seqs.push(mirrored); } else maskStatus('Spiegelbild übersprungen: die andere Seite hat dort ein anderes Netz.');
    }
  }
  seqs.forEach((seq, si) => seq.forEach((c, ci) => all.push({ c, si, ci })));
  // group edge crossings per undirected edge, measured from the lower index
  const groups = new Map();
  for (const r of all) {
    if (r.c.v != null) { r.id = r.c.v; continue; }
    const lo = Math.min(r.c.a, r.c.b); const hi = Math.max(r.c.a, r.c.b);
    r.tt = r.c.a === lo ? r.c.t : 1 - r.c.t;
    const key = lo + ',' + hi;
    if (!groups.has(key)) groups.set(key, { lo, hi, vlo: m.v[lo].clone(), vhi: m.v[hi].clone(), reqs: [] });
    groups.get(key).reqs.push(r);
  }
  for (const g of groups.values()) {
    g.reqs.sort((x, y) => x.tt - y.tt);
    let prev = g.lo; let lastT = -1; let lastId = null;
    for (const r of g.reqs) {
      if (lastId != null && Math.abs(r.tt - lastT) < 0.03) { r.id = lastId; continue; }
      const on = edgePoint(m, g.lo, g.hi, r.tt, norms);  // computed before any insertion: indices lo/hi are stable
      const pos = r.c.mid ? onMiddle(on) : on;
      const k = addOnEdge(m, prev, g.hi, pos);
      r.id = k; prev = k; lastT = r.tt; lastId = k;
    }
  }
  // mirror partners of the new points
  for (const [so, sm] of pairs) {
    for (const r of all) {
      if (r.si !== so || r.c.v != null) continue;
      const twin = all.find((x) => x.si === sm && x.ci === r.ci);
      if (twin && twin.id !== r.id) { m.mir[r.id] = twin.id; m.mir[twin.id] = r.id; }
    }
  }
  let made = 0;
  seqs.forEach((seq, si) => {
    const ids = all.filter((r) => r.si === si).sort((x, y) => x.ci - y.ci).map((r) => r.id);
    const n = ids.length;
    for (let i = 0; i < n - 1 + (closed ? 1 : 0); i++) {
      const u = ids[i]; const w = ids[(i + 1) % n];
      if (u !== w && splitFace(m, u, w)) made++;
    }
  });
  return made;
}

export function knifePreview() {
  if (mk.knifeView) { maskGroup.remove(mk.knifeView); mk.knifeView.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); mk.knifeView = null; }
  const kn = mk.knife;
  const m = maskById(mk.sel);
  if (!kn || !kn.nodes.length || !m) return;
  const g = new THREE.Group();
  // on the net's own skin (skinline.js), pulled like the net: not on the model underneath
  const line = skinPath(m, kn.nodes.map((n) => n.p)).flatMap((p) => p.toArray());
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
  g.add(kn.nodes.length > 1 ? new THREE.Line(lg, withPull(new THREE.LineBasicMaterial({ color: 0xf2c94c, depthTest: false })))
    : new THREE.Points(lg, withPull(dotMaterial(0xf2c94c, 8))));
  // where new points will appear
  const cr = cutCrossings(m, kn.nodes).filter((c) => c.v == null);
  if (cr.length) {
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(cr.flatMap((c) => skinEdge(m, c.a, c.b, c.t).toArray()), 3));
    g.add(new THREE.Points(pg, withPull(dotMaterial(0xf2c94c, 7))));
  }
  g.traverse((o) => { o.renderOrder = 10; o.raycast = () => {}; });
  maskGroup.add(g);
  mk.knifeView = g;
}

export function knifeNode(e, m) {  // a point of the knife line: snapped to a point or an edge of the net, else on the surface
  const i = pickVertex(e, m);
  if (i >= 0) return { p: m.v[i].clone(), v: i };
  const ed = pickEdge(e, m);
  const hit = surfaceHit(e);
  if (ed) return { p: hit ? hit.p : surfSnap(ed.p).p, edge: ed };
  return hit ? { p: hit.p } : null;
}

export function finishKnife() {
  const kn = mk.knife;
  mk.knife = null;
  knifePreview();
  const m = maskById(mk.sel);
  if (!kn || !m) { updateMaskBar(); return; }
  const before = snapshot(m);
  let made = 0;
  if (kn.nodes.length === 1 && kn.nodes[0].edge) {  // one Ctrl+click on an edge: cut the ring of quads
    const { a, b, t } = kn.nodes[0].edge;
    const ring = ringCrossings(m, a, b, t);
    made = applyCut(m, [ring.seq], ring.closed);
    maskStatus(made ? `Ring geschnitten: ${made} Flächen geteilt.` : 'Hier läuft kein Viereck-Ring weiter.', !made);
  } else if (kn.nodes.length > 1) {
    const cr = cutCrossings(m, kn.nodes);
    made = applyCut(m, [cr.map(({ s, ...c }) => c)]);
    maskStatus(made ? `Geschnitten: ${made} Flächen geteilt.` : 'Die Linie kreuzt keine Fläche, nichts geschnitten.', !made);
  } else if (kn.nodes.length === 1) {  // one Ctrl+click that did not land on an edge
    maskStatus('Für einen Ring-Schnitt auf eine Kante klicken, nicht auf einen Punkt (Messer-Werkzeug oder Strg+Klick).', true);
  }
  if (made) { pushHistory(m, before); saveMask(m); mk.dirty.add(m.id); renderFolders(); } else restore(m, before);
  updateMaskBar();
}
window.addEventListener('blur', () => { if (mk.knife) { mk.knife = null; knifePreview(); updateMaskBar(); } });
