// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- the 3D view gets the keys back. A slider, tick, button or dropdown keeps the keyboard focus after a click; the
// numpad (arrow keys without NumLock) would then move the slider instead of the view. So: when the mouse comes onto
// the 3D view, such a control lets go of the focus; a press on the 3D view lets go of any focus, also a text field's
// (the brushes stop the browser's own focus change when they catch the press).
import { isTyping } from './core.js';
import { renderer } from './scene.js';

const canvas = renderer.domElement;
const held = () => {
  const el = document.activeElement;
  return el && el !== document.body && el !== canvas && !el.closest?.('dialog[open]') ? el : null;
};

canvas.addEventListener('pointerenter', () => {
  const el = held();
  if (el && !isTyping(el)) el.blur();  // a text field keeps what is being typed until the press
});
canvas.addEventListener('pointerdown', () => {
  const el = held();
  if (el) el.blur();
}, true);
