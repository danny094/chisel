// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, api } from '../core.js';
import { mk } from '../scene.js';
import { movingIndices } from './proportional.js';
import { weldPairs } from './weld.js';

const KEY = 'chisel-auto-merge';
const box = $('transformMerge');
try { box.checked = localStorage.getItem(KEY) === '1'; } catch { /* storage blocked */ }
box.addEventListener('change', () => {
  try { localStorage.setItem(KEY, box.checked ? '1' : '0'); } catch { /* storage blocked */ }
  box.blur();
});

export const mergeEnabled = () => box.checked;

export async function mergePlan(md) {
  const m = md.m, moving = new Set(movingIndices(md));
  if (m.mirror) for (const i of [...moving]) moving.add(m.mir[i]);
  const response = await api('/api/masks/auto-merge', {method:'POST', body:JSON.stringify({
    id:m.id, verts:m.v.map(p => [p.x,-p.z,p.y]), moving:[...moving], protected:[...(m.cutVerts || [])]
  })});
  return response.pairs;
}

export function autoMerge(m, pairs, extrusion) {
  const selected = new Set(mk.selPts);
  const count = weldPairs(m, pairs, selected, extrusion);
  if (count) mk.selPts = selected;
  return count;
}
