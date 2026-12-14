// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, hooks, showError } from './core.js';
import { controls, renderer, vp } from './scene.js';
import { watchWebGL } from './webgl-recovery.js';
import { blockUnavailableInput } from './webgl-input.js';

const seen = new Set();
export function reportFrameError(err) {
  const msg = String(err?.message || err);
  if (seen.has(msg)) return;
  seen.add(msg);
  console.error('Chisel view: frame step failed', err);
  showError('3D-Ansicht: ' + msg);
}

const canvas = renderer.domElement;
const notice = $('webglStatus');
const message = $('webglMessage');
const retry = $('webglRetry');
const activePointers = new Map();
let blocked = false, canceledPointer = null, orbitEnabled = true;
window.addEventListener('pointerdown', (event) => {
  if (event.target === canvas && viewportContext.ready()) activePointers.set(event.pointerId, event.pointerType);
}, true);
for (const type of ['pointerup', 'pointercancel']) {
  window.addEventListener(type, (event) => activePointers.delete(event.pointerId), true);
}
for (const type of ['pointerdown','pointermove','pointerup','pointercancel','click','dblclick','contextmenu','wheel','keydown','keyup','submit']) {
  window.addEventListener(type, (event) => {
    if (event === canceledPointer || (!blocked && viewportContext.ready())) return;
    blockUnavailableInput(event, vp);
  }, { capture: true, passive: false });
}

const english = {
  lost: '3D editing and project changes are paused while the browser restores WebGL.',
  waiting: 'WebGL has not returned. Your work is still in this tab. Keep it open to resume if the browser restores WebGL.',
  restoring: 'WebGL is back. Drawing a fresh 3D frame…',
  failed: 'The 3D view could not redraw after WebGL returned. Your work is still in this tab.',
};

const deutsch = {
  lost: '3D-Bearbeitung und Projektänderungen pausieren, während der Browser WebGL wiederherstellt.',
  waiting: 'WebGL ist noch nicht zurück. Bearbeiten pausiert. Lass diesen Tab geöffnet. Die Projektübersicht bleibt zum Nachsehen verfügbar.',
  restoring: 'WebGL ist zurück. Die 3D-Ansicht wird neu gezeichnet …',
  failed: 'Die 3D-Ansicht konnte nach der Rückkehr von WebGL nicht neu zeichnen. Deine Änderungen sind noch in diesem Tab.',
};

export const viewportContext = watchWebGL(canvas, {
  contextLost: () => renderer.getContext().isContextLost(),
  notify(phase) {
    notice.dataset.state = phase;
    notice.hidden = phase === 'ready';
    message.textContent = phase === 'ready' ? '' : (window.chiselLang === 'en' ? english : deutsch)[phase];
    retry.hidden = phase !== 'failed';
    retry.textContent = window.chiselLang === 'en' ? 'Redraw 3D view' : '3D-Ansicht neu zeichnen';
  },
  suspend() {
    blocked = true;
    for (const cancel of hooks.webglPause || []) {
      try { cancel(); }
      catch (error) { console.error('Could not suspend a viewport gesture', error); }
    }
    // OrbitControls uses pointercancel to release its internal pointer state. The tool callbacks
    // above have already dropped their own active gesture, so this cannot confirm an edit.
    for (const [pointerId, pointerType] of activePointers) {
      canceledPointer = new PointerEvent('pointercancel', { pointerId, pointerType });
      canvas.dispatchEvent(canceledPointer);
    }
    canceledPointer = null;
    activePointers.clear();
    orbitEnabled = controls.enabled;
    controls.enabled = false;
  },
  resume() {
    controls.enabled = orbitEnabled;
    blocked = false;
  },
  report: (error) => console.error('Chisel view: restored WebGL frame failed', error),
});
retry.addEventListener('click', viewportContext.retry);
