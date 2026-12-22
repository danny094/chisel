// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { $ } from '../core.js';
import { camera, renderer, vp } from '../scene.js';
import { sm } from './mesh.js';
import { sc, sculptStatus } from './state.js';
import { setNetMenu } from './studio.js';
import { voxelBounds, nearestResolution } from './voxel-math.js';

const mmText = value => Number(value.toPrecision(6)).toLocaleString(
  window.chiselLang === 'en' ? 'en' : 'de', {maximumSignificantDigits:6,useGrouping:false});
const dialog = $('voxelDialog'), field = $('voxelMM'), slider = $('voxelSlider');
const apply = $('voxelApply'), open = $('scVoxelOpen');
const grid = document.createElement('div');
grid.className = 'sc-voxel-grid';
grid.setAttribute('aria-hidden','true');
grid.hidden = true;
const label = document.createElement('span');
const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
const lines = document.createElementNS(svg.namespaceURI,'path');
svg.append(lines);
grid.append(svg,label);

// Repeating CSS tiles round each cell to whole pixels on WebKit. Place each
// line from the projected centre instead, so subpixel error cannot accumulate.
function drawGrid(step, extent) {
  const side = extent*2;
  let path = '';
  const n = Math.round(extent/step);
  for (let i=1-n; i<n; i++) {
    const at = extent + i*step;
    path += 'M'+at+' 0V'+side+'M0 '+at+'H'+side;
  }
  lines.setAttribute('d',path);
}
vp.append(grid);

let draft;
function close() {
  draft = null;
  grid.hidden = true;
  dialog.close();
}

// A screen-facing measuring plane at the centre of the active object's bounds.
// The count of displayed cells may be reduced at high density, never their pitch.
function project() {
  if (!draft) return;
  if (draft.mesh !== sm.mesh || !sc.on || sc.busy) return close();
  const {width, height} = renderer.domElement.getBoundingClientRect();
  const center = draft.center.clone().applyMatrix4(camera.matrixWorldInverse);
  const pitch = draft.cell / 1000 * height * camera.projectionMatrix.elements[5] / (-2*center.z);
  center.applyMatrix4(camera.projectionMatrix);
  const x = (center.x+1)*width/2, y = (1-center.y)*height/2;
  grid.hidden = !draft.resolution || !(pitch>0) || center.z>1 || center.z< -1;
  if (!grid.hidden) {
    const stride = Math.max(1, Math.ceil(3/pitch));
    const step = pitch*stride;
    const pixels = Math.min(720,width*.88,height*.88);
    const extent = Math.max(1, Math.floor(pixels/(2*step))) * step;
    const key = [x,y,extent,step,draft.cell,stride,width].join('/');
    if (draft.last !== key) {
      draft.last = key;
      Object.assign(grid.style,{left:x+'px',top:y+'px',width:2*extent+'px',height:2*extent+'px'});
      grid.style.setProperty('--step',step+'px');
      drawGrid(step,extent);
      label.textContent = mmText(draft.cell)+' mm'+(stride>1?' × '+stride:'');
      $('voxelEffective').textContent = draft.caption
        + (stride>1?' · '+window.chiselT('Rasterabstand')+' × '+stride:'');
    }
  }

  const active = draft;
  requestAnimationFrame(() => { if (draft === active) project(); });
}

function update(typed) {
  const text = field.value.trim().replace(',','.');
  const target = /^(?:\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
  const min = +slider.min, max = +slider.max;
  // Allow the rounded endpoints printed by the slider, never silently clamp
  // an out-of-range entry into a very different remesh.
  const outside = target>0 && (target<draft.width/max*(1-1e-5) || target>draft.width/min*(1+1e-5));
  const resolution = typed ? (outside ? null : nearestResolution(draft.width,target,min,max)) : +slider.value;
  draft.resolution = resolution;
  draft.last = null;
  apply.disabled = !resolution;
  field.setAttribute('aria-invalid', String(!resolution));
  if (!resolution) {
    $('voxelEffective').textContent = outside
      ? mmText(draft.width/max)+' – '+mmText(draft.width/min)+' mm'
      : window.chiselT('Positive Zellgröße eingeben');
    return;
  }
  draft.cell = draft.width/resolution;
  draft.caption = window.chiselT('Effektiv')+' · '+mmText(draft.cell)+' mm · '+resolution+' '+window.chiselT('Voxel');
  $('voxelEffective').textContent = draft.caption;
  slider.value = String(resolution);
  if (!typed) field.value = mmText(draft.cell);
}

export function bindVoxelPreview(remesh) {
  open.onclick = () => {
    if (!sm.mesh || sc.busy || sc.strandMode || draft) return;
    const bounds = voxelBounds(sm.pos,sm.mesh.matrix.elements);
    const box = $('sculptNetBtn').getBoundingClientRect();
    setNetMenu(false);
    if (!bounds) {
      sculptStatus(window.chiselT('Vorschau braucht eine gleichmäßige Skalierung.'),true);
      return;
    }
    draft = { mesh:sm.mesh, width:bounds.mm,
      center:new THREE.Vector3(...bounds.center).applyMatrix4(sm.mesh.matrix) };
    slider.value = String(sc.resolution);
    update(false);
    dialog.style.left = Math.max(8,Math.min(box.left,innerWidth-312))+'px';
    dialog.style.top = (box.bottom+6)+'px';
    dialog.showModal();
    field.select();
    project();
  };
  field.oninput = () => update(true);
  slider.oninput = () => update(false);
  $('voxelCancel').onclick = close;
  dialog.oncancel = e => { e.preventDefault(); close(); };
  apply.onclick = () => {
    if (!draft?.resolution || sm.mesh !== draft.mesh) return;
    const preview = {resolution:draft.resolution,previewMM:draft.cell};
    close();
    remesh(preview);
  };
  window.addEventListener('keydown',e=>{
    if (!draft) return;
    e.stopImmediatePropagation();
    if (e.key==='Escape') { e.preventDefault(); close(); }
    if (e.key==='Enter' && e.target===field) { e.preventDefault(); apply.click(); }
  },true);
}
