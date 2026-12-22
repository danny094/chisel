import { viewportMenu } from '../viewport-menu.js';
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
  let group = null;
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

  vp.addEventListener('pointerdown',e=>{
    if (e.button===0 && !radial.contains(e.target)) close();
  },true);
  viewportMenu(()=>idle() && mk.sel,close,e=>{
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
  });
  window.addEventListener('keydown', (e) => {
    if (radial.hidden || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  }, true);
  window.addEventListener('blur', close);
  (hooks.webglPause ||= []).push(close);
  return close;
}
