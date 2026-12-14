// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// The hint bar under the view wraps to more lines for long selections.
// Its height goes to --edit-foot, so overlays such as the shading buttons stay above it.
import { $ } from '../core.js';
import { vp } from '../scene.js';

const foot = $('maskFoot');
if (foot && vp && 'ResizeObserver' in window) {
  new ResizeObserver(() => {
    vp.style.setProperty('--edit-foot', `${Math.ceil(foot.offsetHeight || 0)}px`);
  }).observe(foot);
}
