// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, hooks, ui } from '../core.js';
import { gl } from '../guides/state.js';
import { icon } from '../icons.js';
import { paint } from '../paint.js';
import { mk, renderer, vp } from '../scene.js';
import { maskById } from './state.js';
import { pickFace } from './pick.js';
import { selectionFor, setElements } from './selection.js';
import { groupId } from './facegroups.js';
import { updateMaskBar } from './bar.js';
import { refreshSelection } from './selview.js';
import { previewInput } from './modview.js';

// Reuse the contextual buttons as the single source of availability and execution.
export function installEditRadial(menu) {
  const radial = $('editRadial');
  const canvas = renderer.domElement;
  let press = null, group = null, released = -Infinity;
  const groupButton = document.createElement('button');
  groupButton.type = 'button';
  groupButton.className = 'edit-chip radial-group';
  groupButton.textContent = 'Gruppe auswählen';
  groupButton.addEventListener('click', () => {
    if (idle() && group && group.mask.id === mk.sel && mk.selMode === 'f') {
      const {mask,id,face} = group;
      setElements(mask,mask.faces.flatMap((f,i) => groupId(f) === id ? [i] : []),face);
      refreshSelection(mask);
      updateMaskBar();
    }
    close();
  });
  radial.append(groupButton);

  function close() {
    radial.hidden = true;
    group = null;
    press = null;
  }
  const idle = () => ui.mode === 'full' && document.body.classList.contains('edit-studio') &&
    !ui.placing && !mk.knife && !vp.classList.contains('edit-placing-origin') &&
    mk.sel && mk.tool === 'edit' && !mk.creating && !mk.drag && !mk.modal && !mk.eatMenu && !gl.on && !paint.on;
  const entries = menu.slots().map((_, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'edit-chip radial-slot-' + (i + 1);
    button.addEventListener('click', () => {
      const key = button.dataset.action;
      close();
      if (idle()) menu.run(key);
    });
    radial.append(button);
    return button;
  });

  const modified = e => e.ctrlKey || e.metaKey || e.shiftKey || e.altKey;
  const moved = (p, e) => Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4;
  const clickMs = 300;

  vp.addEventListener('pointerdown', (e) => {
    released = -Infinity;
    if (e.button === 0 && !radial.contains(e.target)) close();
    if (e.target !== canvas || e.button !== 2) return;
    close();
    if (!idle() || modified(e) || e.pointerType === 'touch' || e.isPrimary === false) return;
    press = { id:e.pointerId, x:e.clientX, y:e.clientY, start:e.timeStamp, mask:mk.sel, dragged:false };
  }, true);
  // Keep the shared camera mapping (right pans, middle orbits). Filter only click jitter.
  vp.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id || press.dragged) return;
    press.dragged = moved(press, e) || !!e.getCoalescedEvents?.().some(sample => moved(press, sample));
    if (!press.dragged) e.stopPropagation();  // avoid moving the camera during a click
  }, true);
  function cancel(e) {
    if (press && press.id === e.pointerId) press = null;
  }
  window.addEventListener('pointercancel', cancel, true);
  canvas.addEventListener('lostpointercapture', cancel);
  vp.addEventListener('contextmenu', (e) => {
    // Depending on the browser this arrives either before or after pointerup.
    if (e.target !== canvas || e.button !== 2 || (!press && e.timeStamp - released > clickMs)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  window.addEventListener('pointerup', (e) => {
    const p = press;
    if (!p || p.id !== e.pointerId) return;
    press = null;
    released = e.timeStamp;
    if (e.button !== 2 || p.dragged || moved(p, e) || e.timeStamp - p.start > clickMs ||
        modified(e) || !idle() || mk.sel !== p.mask || e.target !== canvas ||
        document.elementFromPoint(e.clientX, e.clientY) !== canvas) return;
    menu.slots().forEach(({key, label, wheelLabel, icon: art}, i) => {
      const button = entries[i];
      if (button.dataset.action !== key) {
        button.dataset.action = key;
        button.replaceChildren(...(art ? [icon(art)] : []), wheelLabel || label);
      }
      button.disabled = !menu.enabled(key);
    });
    const mask = maskById(mk.sel);
    group = null;
    if (mask?.grouped && mk.selMode === 'f' && !previewInput(mask)) {
      const face = pickFace(e,mask);
      const fallback = selectionFor(mask)?.anchor;
      const index = face >= 0 ? face : fallback;
      const id = groupId(mask.faces[index]);
      if (id) group = {mask,id,face:index};
    }
    groupButton.hidden = !group;
    const view = vp.getBoundingClientRect();
    radial.hidden = false;
    const { width, height } = radial.getBoundingClientRect();
    radial.style.left = `${Math.max(6, Math.min(view.width - width - 6, e.clientX - view.left - width / 2))}px`;
    radial.style.top = `${Math.max(6, Math.min(view.height - height - 6, e.clientY - view.top - height / 2))}px`;
  }, true);
  window.addEventListener('keydown', (e) => {
    if ((radial.hidden && !press) || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  }, true);
  window.addEventListener('blur', close);
  (hooks.webglPause ||= []).push(close);
  return close;
}
