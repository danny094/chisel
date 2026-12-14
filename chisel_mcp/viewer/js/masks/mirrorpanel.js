// SPDX-License-Identifier: AGPL-3.0-or-later
import { $ } from '../core.js';
import { mk } from '../scene.js';
import { updateMaskBar } from './bar.js';
import { maskById } from './state.js';
import { mirrorFrame, mirrorVisible, referenceAllowed, setMirrorFrame, showMirror } from './editmirror.js';
import { applyMirror } from './mirrorcommit.js';
import { freeMesh, changingGeometry } from './workmode.js';

const panel=$('editMirrorPanel'), show=$('editMirrorShow'), ref=$('editMirrorRef');
const axis=$('editMirrorAxis'), note=$('editMirrorNote'), commit=$('editMirrorCommit');
let previous='';
function change(e) {
  const m=maskById(mk.sel);
  if (!freeMesh(m) || mk.joinPending || panel.dataset.mask!==m.id) return;
  if (e.target===show) showMirror(m,show.checked);
  else if (setMirrorFrame(m,ref.value,axis.value)) showMirror(m,true);
  mk.dirty.add(m.id);
  updateMaskBar();
  syncMirror(m);
}
for (const node of [show,ref,axis]) node.onchange=change;
commit.onclick=applyMirror;

export function syncMirror(m) {
  panel.hidden=!freeMesh(m) || !!mk.creating;
  if (panel.hidden) return;
  panel.dataset.mask=m.id;
  const frame=mirrorFrame(m), t=window.chiselT;
  const candidates=mk.list.filter(r=>referenceAllowed(m,r));
  const valid=!frame.id || candidates.some(r=>r.id===frame.id);
  const key=JSON.stringify([m.id,window.chiselLang,frame.id,candidates.map(r=>[r.id,r.name])]);
  if (previous!==key) {
    previous=key;
    ref.replaceChildren(new Option(t('Eigener Ursprung'),''));
    for (const r of candidates) ref.add(new Option(r.name+' · '+r.id,r.id));
    if (!valid) ref.add(new Option(t('Bezug fehlt'),frame.id));
  }
  ref.value=frame.id;
  axis.value=frame.axis;
  show.checked=mirrorVisible(m);
  show.disabled=ref.disabled=axis.disabled=!!mk.joinPending;
  commit.disabled=!show.checked || !valid || changingGeometry(mk) || !!mk.presetHidden;
  note.classList.toggle('invalid',!valid);
  const msg=t(valid ? 'Ebene durch den Ursprung, senkrecht zur lokalen Achse. Nur Vorschau bis zum Anwenden.' : 'Spiegelbezug fehlt. Bitte neu wählen.');
  if (note.textContent!==msg) note.textContent=msg;
}
