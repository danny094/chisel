// SPDX-License-Identifier: AGPL-3.0-or-later
import { $ } from '../core.js';
import { mk } from '../scene.js';
import { updateMaskBar } from './bar.js';
import { maskById } from './state.js';
import { mirrorFrame, mirrorVisible, referenceAllowed, setMirrorFrame, showMirror } from './editmirror.js';
import { checkMirror, presented, invalidate } from './mirrorcheck.js';
import { applyMirror } from './mirrorcommit.js';
import { freeMesh } from './workmode.js';

const panel=$('editMirrorPanel'), show=$('editMirrorShow'), ref=$('editMirrorRef');
const axis=$('editMirrorAxis'), note=$('editMirrorNote'), commit=$('editMirrorCommit');
const cut=$('editBisect'), flip=$('editFlip'), distance=$('editMergeDistance');
const errors={
  mirror_stale:'Spiegelbezug oder Netz geändert. Vorschau erneut öffnen.',
  mirror_uv:'UVs können nicht sicher übernommen werden. Netz unverändert.',
  mirror_seam:'Ungültige Naht oder kollabierte Fläche. Abstand und Bezug prüfen.',
  mirror_limit:'Das Ergebnis überschreitet 20.000 Punkte.',
  mirror_stack:'Vor dem Spiegeln die Modifikatoren anwenden oder entfernen.',
  mirror_protected:'Schutz, Bindung oder Blender-Attribute können nicht sicher übernommen werden.',
  mirror_wires:'Lose Kanten können nicht sicher gespiegelt werden.',
  mirror_rules:'Formbindungen oder Messerpunkte vor dem Spiegeln auflösen.',
  mirror_empty:'Kein Netz auf dieser Seite. Flip oder Bezug prüfen.',
  mirror_hidden:'Verborgene Geometrie betroffen. Erst alles zeigen.',
  mirror_distance:'Gültigen Merge-Abstand in mm eingeben.',
  mirror_busy:'Laufende Bearbeitung zuerst bestätigen oder abbrechen.'
};
let previous='';
function change(e) {
  const m=maskById(mk.sel);
  if (!freeMesh(m) || mk.joinPending || panel.dataset.mask!==m.id) return;
  if (e.target===show) showMirror(m,show.checked);
  else if (setMirrorFrame(m,ref.value,axis.value,{bisect:cut.checked,flip:cut.checked && flip.checked,
    distance:distance.validity.valid ? distance.valueAsNumber : null})) showMirror(m,true);
  invalidate(m);
  updateMaskBar();
  syncMirror(m);
}
for (const node of [show,ref,axis,cut,flip]) node.onchange=change;
distance.oninput=change;
distance.onkeydown=e=>{
  if (e.key==='Enter') distance.blur();
  if (e.key==='Escape' && show.checked) {
    e.preventDefault(); e.stopPropagation();
    distance.blur(); show.click();
  }
};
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
  cut.checked=frame.bisect;
  flip.checked=frame.flip;
  if (document.activeElement!==distance) distance.value=frame.distance?.toFixed(2) ?? '';
  show.disabled=ref.disabled=axis.disabled=cut.disabled=distance.disabled=!!mk.joinPending;
  flip.disabled=!frame.bisect || !!mk.joinPending;
  const {result,problem}=checkMirror(m,()=>syncMirror(m));
  commit.disabled=$('editMirrorApply').disabled=!presented(m);
  let msg=t('Ebene durch den Ursprung, senkrecht zur lokalen Achse. Nur Vorschau bis zum Anwenden.');
  if (problem) msg=t(errors[problem] || 'Vorschau nicht sicher. Netz unverändert.');
  else if (show.checked && !result) msg=t('Spiegelvorschau wird geprüft …');
  else if (result) {
    const side=frame.bisect ? (frame.flip?'−':'+')+frame.axis+' '+t('bleibt.')+' ' : '';
    msg=side+t(result.seams.length?'Die Naht verbindet beide Hälften.':'Keine gemeinsame Naht.');
    if (result.crossing) msg=t('Beide Seiten bleiben. Überlappung möglich.')+' '+msg;
  }
  note.classList.toggle('invalid',!!problem || !!result?.crossing);
  if (note.textContent!==msg) note.textContent=msg;
}
