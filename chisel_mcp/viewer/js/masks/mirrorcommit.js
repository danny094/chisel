// SPDX-License-Identifier: AGPL-3.0-or-later
import { api } from '../core.js';
import { renderFolders } from '../folders.js';
import { mk } from '../scene.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { pushHistory, snapshot } from './edit.js';
import { mirrorPlaneFor, mirrorVisible, mirroredPatch, showMirror } from './editmirror.js';
import { awaitMaskSaves } from './save.js';
import { fromServer, maskById, loadMasks } from './state.js';
import { changingGeometry } from './workmode.js';

export async function applyMirror() {
  const m=maskById(mk.sel);
  if (!mirrorVisible(m) || mk.creating) return;
  if (m.isolation) return maskStatus('Verborgene Geometrie betroffen. Erst alles zeigen.',true);
  if (changingGeometry(mk) || mk.presetHidden)
    return maskStatus('Laufende Bearbeitung zuerst bestätigen oder abbrechen.',true);
  const plane=mirrorPlaneFor(m);
  if (!plane) return maskStatus('Spiegelbezug fehlt. Bitte neu wählen.',true);
  const ref=plane.ref;
  const ids=ref===m ? [m.id] : [m.id,ref.id];
  mk.joinPending=new Set(ids);
  mk.pending++;
  updateMaskBar();
  let sent=false;
  try {
    await awaitMaskSaves(ids);
    if (m!==maskById(mk.sel) || !mirrorVisible(m) || m.unsavedEdit) return;
    if (mk.modal || mk.drag || mk.knife || mk.modPreview || mk.presetHidden || mk.creating) return;
    const revision=m.changed || m.created;
    if (mirrorPlaneFor(m)?.ref!==ref || ref.unsavedEdit) throw Error('Spiegelbezug fehlt. Bitte neu wählen.');
    const patch=mirroredPatch(m);
    if (ref!==m) patch.mirror_reference={id:ref.id,revision:ref.changed || ref.created};
    const before=snapshot(m), body=JSON.stringify(patch);
    sent=true;
    const res=await api('/api/masks/'+m.id,{method:'POST',body,headers:{'X-Chisel-Mask-Revision':revision}});
    if (res.id!==m.id || !res.changed || res.changed===revision || maskById(m.id)!==m ||
        (m.changed || m.created)!==revision) throw Error('Mask revision changed.');
    const result=fromServer(res);
    pushHistory(result,before);
    delete result.checkStep; // already confirmed by the server
    mk.list[mk.list.indexOf(m)]=result;
    mk.joinEpoch=(mk.joinEpoch||0)+1;
    mk.lastExtrusion=mk.hover=mk.pick=null;
    mk.dirty.add(m.id);
    showMirror(m,false);
    renderFolders();
    maskStatus(res.blender_warning || '',!!res.blender_warning);
  } catch (err) {
    if (sent) mk.reload=true;
    maskStatus(err.message,true);
  } finally {
    mk.joinPending=null;
    mk.pending--;
    if (!mk.pending && mk.reload) { mk.reload=false; loadMasks(); }
    updateMaskBar();
  }
}
