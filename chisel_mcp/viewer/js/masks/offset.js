// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $ } from '../core.js';
import { mk } from '../scene.js';

// ---- how the net sits over the form (display only; the mask's points and "Netz erzeugen" are not changed)
// "Vor der Form" pulls the drawing toward the camera, like the offset of Blender's Retopology overlay: every vertex
// moves along its own view ray, so it stays exactly where it is on screen (same size, same silhouette) and only
// its depth changes; bumps of the model no longer cover it. "Abstand" in mm lifts it along the normals as well,
// like a shrinkwrap offset (a floating shell; on thin parts it stands off visibly).

const KEY = 'chisel-mask-offset';
const PULL_STEP = 0.002;  // one step = 0.2 % of the camera distance (1 mm at 50 cm)
export const offset = { pull: 3, mm: 0 };
try { Object.assign(offset, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* storage blocked */ }
export const pullUniform = { value: offset.pull * PULL_STEP };
let pullScale = 1;  // smaller in an orthographic axis view (viewortho.js): the camera is much farther away there
/** the pull as a share of the camera distance, times `k` (so it stays the same in millimetres) */
export function setPullScale(k) { pullScale = k; pullUniform.value = offset.pull * PULL_STEP * pullScale; }

/** Let a material of the drawn net use the pull toward the camera. */
export function withPull(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uMaskPull = pullUniform;
    shader.vertexShader = 'uniform float uMaskPull;\n' + shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n\tif (projectionMatrix[3][3] == 0.0) mvPosition.xyz *= 1.0 - uMaskPull; else mvPosition.z *= 1.0 - uMaskPull;\n\tgl_Position = projectionMatrix * mvPosition;');
  };
  material.customProgramCacheKey = () => 'chisel-mask-pull';
  return material;
}

/** The lift along the normals in metres (added to the drawing's own small lift). */
export const extraLift = () => Math.max(0, Number(offset.mm) || 0) / 1000;

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(offset)); } catch { /* storage blocked */ }
}

function show() {
  $('maskPull').value = String(offset.pull);
  $('maskPullVal').textContent = String(offset.pull);
  $('maskLift').value = String(offset.mm);
}

$('maskPull').addEventListener('input', (e) => {
  offset.pull = Number(e.target.value);
  pullUniform.value = offset.pull * PULL_STEP * pullScale;
  $('maskPullVal').textContent = String(offset.pull);
  save();
});
$('maskLift').addEventListener('change', (e) => {
  const v = Math.max(0, Math.min(20, Number(String(e.target.value).replace(',', '.')) || 0));
  offset.mm = Math.round(v * 10) / 10;
  e.target.value = String(offset.mm);
  save();
  for (const id of mk.views.keys()) mk.dirty.add(id);  // redraw every mask with the new lift
});
show();
