// SPDX-License-Identifier: AGPL-3.0-or-later
// Only the active sculpt surface uses the look. GLB, masks and native materials are untouched.
import { $ } from '../core.js';
import { makeMatcap, materials } from '../scene.js';

const colors = [
  ['Sand', '#e4d5bf'], ['Terrakotta', '#da815d'], ['Rosé', '#c78f9e'],
  ['Salbei', '#76b3ab'], ['Blau', '#799dc7'], ['Grau', '#999ea6'],
];
const steel = [[0,'#f5fcff'], [.17,'#b2cde3'], [.37,'#48637f'], [.48,'#1b2539'],
  [.56,'#647281'], [.61,'#ebfaff'], [.75,'#62748c'], [.9,'#17202d'], [1,'#7398ab']];
const cache = new Map([['neutral0', materials.matcap]]);
function surface({cap, color}) {
  const key = cap === 'steel' ? cap : 'neutral' + color;
  if (!cache.has(key)) {
    const material = materials.matcap.clone();
    if (cap === 'steel') material.matcap = makeMatcap(steel);
    else material.color.set(colors[color][1]);
    cache.set(key, material);
  }
  return cache.get(key);
}

export function loadLook(id) {
  const key = id && 'chisel-sculpt-look-' + id;
  let saved;
  try { if (key) saved = JSON.parse(localStorage.getItem(key)); } catch { /* private browsing */ }
  const color = Number.isInteger(saved?.color) && colors[saved.color] ? saved.color : 0;
  const look = { key, opacity: 1, color, cap: saved?.cap === 'steel' ? 'steel' : 'neutral' };
  look.material = surface(look);
  return look;
}

export const displayPanel = $('scDisplay');
const button = $('scDisplayBtn');
export function closeDisplay() {
  displayPanel.hidden = true;
  button.setAttribute('aria-expanded', 'false');
}

// Opacity belongs to this loaded surface only. It is never saved with the look.
export function syncOpacity(sm) {
  const percent = Math.round((sm.look?.opacity ?? 1) * 100);
  const paused = percent === 0;
  $('scOpacity').value = percent;
  $('scOpacityValue').value = percent + ' %';
  $('scOpacityReset').disabled = percent === 100;
  $('scOpacityHint').classList.toggle('paused', paused);
  $('scOpacityHint').textContent = window.chiselT(paused ? 'Pinsel pausiert' : 'Nur die aktive Form');
  $('sculptTools').inert = paused;
  $('scPaused').hidden = !paused;
  $('scPaused').textContent = paused ? sm.obj + ' ' + window.chiselT('unsichtbar · Zum Formen die Sculpt-Deckkraft erhöhen.') : '';
}

export function bindAppearance(sm, paintMarks, hideRing, maskControls) {
  function fade(percent) {
    if (!sm.mesh || !sm.look) return;
    const wasVisible = sm.mesh.visible;
    sm.look.opacity = percent / 100;
    if (!percent) hideRing();
    paintMarks();
    syncOpacity(sm);
    if (sm.mesh.visible !== wasVisible) maskControls();
  }
  const slider = $('scOpacity');
  slider.oninput = e => fade(e.target.valueAsNumber);
  // Let Home reach the range minimum instead of framing the viewport.
  slider.onkeydown = e => { if (e.key === 'Home') e.stopPropagation(); };
  $('scOpacityReset').onclick = () => fade(100);
  const palette = $('scPalette');
  const swatches = colors.map(([name, value], color) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.backgroundColor = value;
    b.title = window.chiselT(name);
    b.setAttribute('aria-label', b.title);
    b.onclick = () => change({ color });
    palette.append(b);
    return b;
  });
  const caps = $('scCaps').querySelectorAll('button');
  for (const b of caps) b.onclick = () => change({cap:b.dataset.cap});

  function change(values) {
    if (!sm.look || !sm.mesh) return;
    const look = Object.assign(sm.look, values);
    look.material = surface(look);
    sm.isolation?.band?.syncLook();
    const {key, color, cap} = look;
    if (key) {
      try { localStorage.setItem(key, JSON.stringify({color, cap})); }
      catch { look.temporary = true; }
    }
    paintMarks();
    update();
  }
  function update() {
    const {cap, color, key, temporary} = sm.look;
    $('scBlobColors').hidden = !key;
    $('scColorName').textContent = window.chiselT(colors[color][0]);
    $('scColorHint').textContent = window.chiselT(temporary ? 'Nur in dieser Ansicht' : 'Nur für diesen Blob');
    $('scCapHint').textContent = window.chiselT(cap === 'steel'
      ? 'Stahl hat eine eigene Farbe. Neutral zeigt wieder die gewählte Farbe.'
      : 'Weiches Studiolicht');
    swatches.forEach((b, i) => b.setAttribute('aria-pressed', String(color === i)));
    for (const b of caps) b.setAttribute('aria-pressed', String(cap === b.dataset.cap));
    $('scCaps').style.setProperty('--clay', colors[color][1]);
  }
  button.onclick = () => {
    if (!displayPanel.hidden || !sm.look) return closeDisplay();
    update();
    displayPanel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
  };
  document.addEventListener('pointerdown', e => {
    if (!button.contains(e.target) && !displayPanel.contains(e.target)) closeDisplay();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDisplay(); });
}
