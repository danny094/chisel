// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- "Frei im Raum" (m.space): the whole mask is modelled freely in space, like a mesh in Blender. No tool lays
// its points onto the model (surface.js surfSnap, draw.js edgePoint), new points sit on the edges they cut, and
// "Netz erzeugen" only subdivides it. The magnet still snaps on request. Switching it off moves nothing: "Exakt"
// or "Glatt" lay chosen faces onto the model again.
import { $ } from '../core.js';
import { mk } from '../scene.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { pushHistory, snapshot } from './edit.js';
import { saveMask } from './save.js';
import { maskById } from './state.js';

const box = $('maskSpace');

box.addEventListener('change', () => {
  const m = maskById(mk.sel);
  if (!m) { sync(); return; }
  const before = snapshot(m);
  m.space = box.checked;
  pushHistory(m, before);
  mk.dirty.add(m.id);
  if (saveMask(m)) maskStatus(m.space ? 'Frei im Raum: kein Punkt dieser Maske wird mehr aufs Modell gelegt. Der Magnet rastet nur, wenn du ihn nutzt.'
    : 'Frei im Raum aus: die Punkte bleiben, wo sie sind. „Exakt“ oder „Glatt“ legen gewählte Flächen wieder aufs Modell.');
  updateMaskBar();
});

function sync() {  // the tile shows the chosen mask's state
  const m = maskById(mk.sel);
  box.checked = !!m?.space;
  box.disabled = !m;
}
setInterval(sync, 300);
