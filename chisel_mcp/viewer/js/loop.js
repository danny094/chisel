// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { $, fmtTime, hooks } from './core.js';
import { reportFrameError, viewportContext } from './framewatch.js';
import { stepFolderAnim } from './folders.js';
import { stepSnap, stopSnap, updateGizmo } from './gizmo.js';
import { stepRulers } from './masks/rulers.js';
import { stepMeasures } from './masks/measureview.js';
import { stepMoveGizmo } from './masks/movegizmo.js';
import { stepMasks } from './masks/snap.js';
import { followLight } from './look.js';
import { stepBackground } from './reference-background.js';
import { updateRefPlanes } from './references.js';
import { action, camera, clips, clock, controls, fitViewport, fold, mixer, playing, renderer, scene, speed, updatePins } from './scene.js';

// ------------------------------------------------------------------ jobs
export const jobs = new Map();
export function onJob(data) {
  if (['queued', 'running'].includes(data.status)) jobs.set(data.job_id, data); else jobs.delete(data.job_id);
  const pill = $('jobs');
  pill.hidden = !jobs.size;
  if (jobs.size) {
    const j = [...jobs.values()][0];
    $('jobsText').textContent = `${j.label}${j.progress ? ' · ' + Math.round(j.progress * 100) + ' %' : ''}${jobs.size > 1 ? ` (+${jobs.size - 1})` : ''}`;
  }
}

hooks.viewportReady = viewportContext.ready;
(hooks.webglPause ||= []).push(() => { stopSnap(); fold.anim = null; });

export function tick() {
  requestAnimationFrame(tick);  // first: an error in one step must not stop drawing for good
  const dt = clock.getDelta();
  try {
    if (viewportContext.ready()) step(dt);
    else viewportContext.recover(() => {
      fitViewport();
      stepMasks();
      renderer.render(scene, camera);
    });
  } catch (err) { reportFrameError(err); }
}

function step(dt) {
  stepSnap();
  updateRefPlanes();
  if (mixer && playing) mixer.update(dt * speed);
  if (action && clips.length) {
    const dur = action.getClip().duration || 1;
    const t = action.time % dur;
    if (playing) $('scrub').value = String(Math.round(t / dur * 1000));
    $('tNow').textContent = fmtTime(t);
  }
  stepFolderAnim();
  stepMasks();
  stepMoveGizmo();
  controls.update();
  hooks.drawRig?.();
  followLight();
  hooks.stepQuick?.();
  stepRulers();
  stepBackground();
  renderer.render(scene, camera);
  stepMeasures();
  updatePins();
  updateGizmo();
}
