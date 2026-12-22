// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { api, hooks } from '../core.js';
import { mk } from '../scene.js';
import { renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { pushHistory } from './edit.js';
import { guardIntact } from './editguard.js';
import { groupIds } from './facegroups.js';
import { awaitMaskSaves } from './save.js';
import { fromServer, loadMasks, maskById } from './state.js';
import { clearElements } from './selection.js';

function wire(m) {
  return {verts:m.v.map(p=>[p.x,-p.z,p.y]),faces:m.faces,mir:m.mir || m.v.map((_,i)=>i),
    face_groups:m.groups || groupIds(m),form_rules:m.form_rules};
}

export async function commitPreset(m,plan,stack=null,inverse=null) {
  if (mk.joinPending || mk.modal || mk.drag || mk.creating) return false;
  const step=stack?.at(-1)?.preset;
  const splitting=Number.isInteger(plan?.group);
  if (!step && !splitting && (m.isolation || (m.edit_guard && !guardIntact(m,{...plan.result,grouped:false,face_groups:plan.result.groups || groupIds(plan.result) || []})))) {
    maskStatus(m.isolation?'Verborgene Geometrie betroffen. Erst alles zeigen.':'Geschützte Geometrie betroffen. Aktion abgebrochen.',true);
    return false;
  }
  const affected=new Set([m.id,...(step?.parts || [])]);
  mk.joinPending=affected;
  mk.pending++;
  let requested=false;
  try {
    await awaitMaskSaves([...affected]);
    if (maskById(m.id)!==m || m.id!==mk.sel || m.unsavedEdit) throw new Error('Mask revision changed.');
    const revision=m.changed || m.created;
    const payload=step ? {step:step.token} : splitting ? {group:plan.group,language:window.chiselLang} :
      {patch:wire(plan.result),parts:plan.parts.map(wire),language:window.chiselLang};
    requested=true;
    if (!step && !splitting && m.modifiers?.length) {
      // Only original vertices, in stable order. The server maps its own
      // modifier list to the compacted patch, including hidden rows.
      const retained=new Set(plan.result.v);
      payload.keep=m.v.flatMap((p,i)=>retained.has(p)?[i]:[]);
    }
    const res=await api('/api/masks/preset',{method:'POST',body:JSON.stringify({
      target:m.id,revision,...payload,
    })});
    if ((splitting && res.added?.length!==1) || res.mask?.id!==m.id || !res.step || !res.mask.changed || res.mask.changed===revision ||
        maskById(m.id)!==m) throw new Error('Could not confirm the preset revision.');
    const target=fromServer(res.mask), added=res.added.map(fromServer);
    mk.joinEpoch=(mk.joinEpoch || 0)+1;
    mk.list=mk.list.filter(x=>!res.removed.includes(x.id)).map(x=>x===m?target:x).concat(added);
    for (const id of res.removed) {
      mk.objSel.delete(id);
      mk.history.delete(id);
      mk.future.delete(id);
      if (mk.active===id) mk.active=null;
    }
    const ids=added.map(x=>x.id);
    const entry={preset:{token:res.step,parts:ids}};
    if (stack) { stack.pop(); inverse.push(entry); }
    else pushHistory(target,entry);
    for (const id of [m.id,...res.removed,...ids]) { affected.add(id); mk.dirty.add(id); }
    mk.objUndo=mk.objUndo?.filter(s=>!s.items?.some(([id])=>affected.has(id)) &&
      !s.ids?.some(id=>affected.has(id)) && !affected.has(s.target)) || [];
    mk.lastExtrusion=mk.pick=mk.hover=null;
    clearElements();
    mk.selPts.clear();
    renderFolders();
    if (res.blender_warning) maskStatus(res.blender_warning,true);
    return true;
  } catch (err) {
    if (requested) mk.reload=true;
    maskStatus(err.message,true);
    return false;
  } finally {
    mk.joinPending=null;
    mk.pending--;
    updateMaskBar();
    if (mk.reload && !mk.pending) { mk.reload=false; loadMasks(); }
  }
}

// Block intervening gestures until the server has acknowledged both sides of the step.
export async function separateGroup(m,group) {
  return commitWithDialog(m,{group});
}
hooks.restorePreset=(m,stack,inverse)=>commitWithDialog(m,null,stack,inverse);
async function commitWithDialog(m,plan,stack,inverse) {
  if (mk.joinPending) return;
  const busy=document.createElement('dialog');
  busy.className='preset-busy';
  busy.textContent=window.chiselT('Speichern …');
  busy.oncancel=e=>e.preventDefault();
  busy.onkeydown=e=>e.stopPropagation();
  document.body.append(busy);
  busy.showModal();
  try { return await commitPreset(m,plan,stack,inverse); }
  finally { busy.close(); busy.remove(); }
}
