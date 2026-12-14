// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Full Mode: the head bars (object / edit / sculpt / guide) sit below the 3D view's own top row; the guide tool
// and the tool columns on the left start below whichever head bar is showing, also when it wraps into two rows.
// Sets --hb on the 3D view: the bottom of the visible head bar + a gap (style.css uses it).
const vp = document.getElementById('vp');
const bars = [...vp.querySelectorAll('.maskhead')];
const GAP = 8;

function place() {
  let bottom = 0;
  for (const b of bars) if (!b.hidden && b.offsetParent !== null) bottom = Math.max(bottom, b.offsetTop + b.offsetHeight);
  vp.style.setProperty('--hb', `${(bottom || 100) + GAP}px`);
}

const resize = new ResizeObserver(place);
const shown = new MutationObserver(place);
for (const b of bars) {
  resize.observe(b);
  shown.observe(b, { attributes: true, attributeFilter: ['hidden'] });
}
place();
