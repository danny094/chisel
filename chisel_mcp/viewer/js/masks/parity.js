// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the drawing of the masks checked against Blender (tests/mask_parity_test.py). What the viewer shows must be
// what Blender has: every vertex of the fill and wire buffers that go to the GPU is compared with the mask objects
// as Blender has them (/api/masks/blender, Blender's own triangles), in Blender's world coordinates, both ways
// (viewer -> Blender and Blender -> viewer, so a different split of a face shows too). Open the viewer with
// ?check=parity: the report lands as JSON in <pre id="chiselCheck">, in the page title (PARITY OK / FAIL) and at
// the server (/api/check/parity).
import * as THREE from 'three';
import { api, params, ui } from '../core.js';
import { buildMaskView, disposeMaskView, faceTriangles } from './draw.js';
import { loadMasks } from './state.js';
import { ensureSurface } from './surface.js';
import { maskGroup, mk, root } from '../scene.js';

const toBl = (v) => new THREE.Vector3(v.x, -v.z, v.y);  // viewer world -> Blender world (scene.js toBlender, unrounded)
const _t = new THREE.Triangle(); const _q = new THREE.Vector3(); const _l = new THREE.Line3();
const toTri = (p, tris) => Math.min(...tris.map(([a, b, c]) => _t.set(a, b, c).closestPointToPoint(p, _q).distanceTo(p)));
const toSeg = (p, segs) => Math.min(...segs.map(([a, b]) => _l.set(a, b).closestPointToPoint(p, true, _q).distanceTo(p)));
const sorted = (t) => [...t].sort((x, y) => x - y).join();

function buffers(group) {  // the fill triangles and wire segments exactly as uploaded, in Blender's coordinates
  group.updateMatrixWorld(true);
  const fill = []; const wire = [];
  group.traverse((o) => {
    const a = o.geometry?.attributes?.position;
    if (!a) return;
    const at = (i) => toBl(new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld));
    if (o.isMesh) {
      const ix = o.geometry.index; const n = ix ? ix.count : a.count;
      for (let t = 0; t < n; t += 3) fill.push([0, 1, 2].map((j) => at(ix ? ix.getX(t + j) : t + j)));
    } else if (o.isLineSegments && o.renderOrder === 7) {
      for (let i = 0; i + 1 < a.count; i += 2) wire.push([at(i), at(i + 1)]);
    }
  });
  return { fill, wire };
}

export async function parityReport(tolMm = 0.001) {
  const tol = tolMm / 1000;
  const blender = (await api('/api/masks/blender')).masks || [];
  const out = { ok: true, tolMm, masks: [] };
  for (const b of blender) {
    const m = mk.list.find((x) => x.id === b.id);
    if (!m) { out.ok = false; out.masks.push({ id: b.id, error: 'not in the viewer' }); continue; }
    disposeMaskView(m.id);
    buildMaskView(m);
    const g = mk.views.get(m.id);
    const BV = b.verts.map((v) => new THREE.Vector3(...v));
    const btris = b.tris.map((t) => t.map((i) => BV[i]));
    const bsegs = b.edges.map(([x, y]) => [BV[x], BV[y]]);
    const { fill, wire } = buffers(g);
    const pts = g.userData.vpos.map((p) => toBl(p.clone().applyMatrix4(g.matrixWorld)));
    const r = { id: b.id, name: b.name, modifiers: b.modifiers };
    r.sameFaces = JSON.stringify(m.faces) === JSON.stringify(b.faces);
    const vt = new Set(m.faces.flatMap((f) => faceTriangles(m, f)).map(sorted));
    r.sameTriangles = vt.size === b.tris.length && b.tris.every((t) => vt.has(sorted(t)));
    r.pointsMm = pts.length === BV.length ? Math.max(0, ...pts.map((p, i) => p.distanceTo(BV[i]))) * 1000 : Infinity;
    r.fillToBlenderMm = Math.max(0, ...fill.flat().map((p) => toTri(p, btris))) * 1000;
    r.blenderToFillMm = Math.max(0, ...btris.flatMap(([x, y, z]) => [x, y, z, x.clone().add(y).add(z).divideScalar(3),
      x.clone().lerp(y, 0.5), y.clone().lerp(z, 0.5), z.clone().lerp(x, 0.5)]).map((p) => toTri(p, fill))) * 1000;
    r.wireToBlenderMm = Math.max(0, ...wire.flat().map((p) => toSeg(p, bsegs))) * 1000;
    r.blenderToWireMm = Math.max(0, ...bsegs.map(([x, y]) => toSeg(x.clone().lerp(y, 0.5), wire))) * 1000;
    r.ngons = m.faces.filter((f) => f.length > 4).length;
    r.ok = r.sameFaces && !r.modifiers.length && ['pointsMm', 'fillToBlenderMm', 'blenderToFillMm', 'wireToBlenderMm', 'blenderToWireMm']
      .every((k) => r[k] <= tolMm);
    out.ok &&= r.ok;
    out.masks.push(r);
  }
  return out;
}

async function runCheck() {  // ?check=parity: wait for the model and the masks, then report
  const pre = document.createElement('pre');
  pre.id = 'chiselCheck';
  pre.textContent = 'running';
  document.body.append(pre);
  try {
    for (let i = 0; i < 600 && !root; i++) await new Promise((r) => setTimeout(r, 100));
    if (!root) throw new Error('no model loaded');
    ui.mode = 'full';
    maskGroup.visible = true;
    await loadMasks();
    if (!ensureSurface()) throw new Error('no surface');
    const report = await parityReport(Number(params.get('tol')) || 0.001);
    report.run = params.get('run') || '';
    pre.textContent = JSON.stringify(report);
    document.title = report.ok ? 'PARITY OK' : 'PARITY FAIL';
  } catch (err) {
    pre.textContent = JSON.stringify({ ok: false, run: params.get('run') || '', error: String(err?.message || err) });
    document.title = 'PARITY FAIL';
  }
  // also to the server: a test driver reads it there (a headless browser's own output is not reliable)
  try { await api('/api/check/parity', { method: 'POST', body: pre.textContent }); } catch { /* no server: the page has it */ }
}
if (params.get('check') === 'parity') runCheck();
