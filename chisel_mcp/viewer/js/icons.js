// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- icons in the page: an element with data-icon="name" gets that icon of iconset.js when this module loads;
// icon(name) makes one for buttons built later (modpanel.js). Every copy gets its own gradient ids, so an icon
// shown twice (or inside a hidden part of the page) never borrows a gradient from another copy.
import { ICONS } from './iconset.js';

// Approved Edit artwork shares control elements with the Object and Sculpt studios.
const editArt = new Set([
  'edit_box_select', 'poly_loop_cut', 'poly_replace_preset', 'select', 'rings', 'knife', 'sel_vertex', 'sel_edge', 'sel_face', 'fill_hole',
  'bevel', 'bind_model', 'bind_smooth', 'bind_free', 'bind_space',
]);

let copies = 0;
function svg(name) {
  const src = ICONS[name];
  if (!src) return '';
  const n = ++copies;
  return src.replace(/id="([^"]+)"/g, `id="$1-${n}"`).replace(/url\(#([^)]+)\)/g, `url(#$1-${n})`);
}

/** fill an element with an icon (it becomes decorative: the button around it carries the name) */
export function paintIcon(el, name = el.dataset.icon) {
  el.classList.add('ico');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = svg(name);
  if (editArt.has(name) || name === 'relax') {
    const img = document.createElement('img');
    img.className = 'edit-icon-art';
    img.src = name === 'relax' ? 'img/start/relax.svg' : `img/edit/${name}.svg`;
    img.alt = '';
    el.prepend(img);
  }
  return el;
}

/** a new <span> holding the icon */
export const icon = (name) => paintIcon(document.createElement('span'), name);

for (const el of document.querySelectorAll('[data-icon]')) paintIcon(el);
