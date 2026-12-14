// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors

// While WebGL is down, the project browser may read and navigate but cannot replace
// the current scene. Mark only actions that cannot save, load or mutate that scene.
const readOnlyControls = [
  '#webglStatus', '#startOpen', '.brand-home', '#startScreen [data-filter]',
  '#startScreen .start-folder', '#startScreen .start-crumbs button',
  '#startNewCancel', '#startConfirmNo', '#boClose',
].join(', ');

export function blockUnavailableInput(event, viewport) {
  const target = event.target;
  const safe = !!target?.closest?.(readOnlyControls);
  if (event.type === 'keydown' || event.type === 'keyup') {
    // The global modeling shortcuts must not see these keys, even when focus is
    // on a read-only control. Native focus, scrolling and button activation still work.
    event.stopImmediatePropagation();
    if (['Tab', 'Escape', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key)
        || (safe && ['Enter', ' '].includes(event.key)) || event.metaKey) return;
    event.preventDefault();
    return;
  }
  if (event.type === 'wheel') {
    event.stopImmediatePropagation();
    if (target?.closest?.('#vp') === viewport) event.preventDefault();
    return;
  }
  // Let reading/navigation controls receive an ordinary press and click. A
  // submit or a still-moving pointer must never reach an editing handler.
  if (safe && event.type === 'click') return;
  if (safe && ['pointerdown', 'pointerup'].includes(event.type)) {
    event.stopImmediatePropagation();
    return;
  }
  event.stopImmediatePropagation();
  if (event.type !== 'pointermove') event.preventDefault();
}
