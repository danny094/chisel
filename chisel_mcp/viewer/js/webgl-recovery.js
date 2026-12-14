// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors

// Three already restores its GPU internals. This gate keeps the same CPU scene and does
// not reopen input until the restored renderer has completed a frame.
export function watchWebGL(canvas, { contextLost, notify, suspend, resume, report, waitMs = 8000 }) {
  let phase = 'ready';
  let timer;
  function announce(next) {
    phase = next;
    notify(next);
  }
  function lost() {
    if (phase === 'lost' || phase === 'waiting') return;
    const wasReady = phase === 'ready';
    clearTimeout(timer);
    announce('lost');
    timer = setTimeout(() => announce('waiting'), waitMs);
    if (wasReady) suspend();
  }
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    lost();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    if (phase === 'ready') return;
    clearTimeout(timer);
    announce('restoring');
  });

  function ready() {
    if (contextLost()) lost();
    return phase === 'ready';
  }
  function recover(redraw) {
    if (phase !== 'restoring') return;
    if (contextLost()) { lost(); return; }
    try { redraw(); }
    catch (error) {
      if (contextLost()) lost();
      else { announce('failed'); report(error); }
      return;
    }
    if (contextLost()) { lost(); return; }
    if (phase !== 'restoring') return;
    announce('ready');
    resume();
  }
  function retry() {
    if (phase === 'failed' && !contextLost()) announce('restoring');
  }
  return { ready, recover, retry };
}
