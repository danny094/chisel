// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Object Mode actions on whole masks, like Blender: G move, R rotate, S scale (X / Y / Z lock an axis),
// Shift+D duplicate, Ctrl+M mirror across X, Ctrl+J join into the active mask, M move to a folder, Ctrl+Z undo.
// A mask lies on the form: after a transform every point goes back onto the surface (like a Shrinkwrap modifier).
// As in Blender, separate masks are separate objects: moving one does not drag a neighbour along, a shared seam
// opens (keep it by moving its points in Edit Mode).
import * as THREE from 'three';
import { commitPart, partHistory, previewPart } from './sculptobject.js';
import { copyGroup, groupIds, joinedGroups, readGroups } from './facegroups.js';
import { $, api, hooks, showError } from '../core.js';
import { partPivot, objectCenter } from './objectpivot.js';
import { fold, mk, camera, controls, toBlender, vp } from '../scene.js';
import { folderById, renderFolders } from '../folders.js';
import { maskStatus, updateMaskBar } from './bar.js';
import { pkey } from './draw.js';
import { axes, displacement, componentOffset } from './components.js';
import { clearNumber, enterNumber } from './measureinput.js';
import { AXIS, axisMove } from './axis.js';
import { autoPair, restore, snapshot } from './edit.js';
import { screenOf } from './pick.js';
import { awaitMaskSaves, patchMask, prepareMaskSave, rigidBody, saveMask } from './save.js';
import { modsBody, trackMods } from './modifiers.js';
import { fromServer, loadMasks, maskById } from './state.js';
import { ensureSurface, mirrorX, onMiddle, rayFrom, surfSnap } from './surface.js';
import { raycaster } from '../notes.js';
import { rulePosition } from './formrules.js';
import { adoptRigid, isRigid, mirrorPlane, movePlane } from './rigid.js';

mk.objModal = null;
mk.objUndo = [];
const chosenMasks = () => [...mk.objSel].map(maskById).filter(Boolean);
const NAME = { grab: 'Verschieben', rotate: 'Drehen', scale: 'Skalieren' };

export function remember(step) { if (mk.partRedo) mk.partRedo.length=0; mk.objUndo.push(step); if (mk.objUndo.length > 50) mk.objUndo.shift(); }
function planeHit(ev, c) {
  rayFrom(ev);
  const n = camera.getWorldDirection(new THREE.Vector3());
  return raycaster.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, c), new THREE.Vector3()) || c.clone();
}
// new positions onto the form (a rigid point stays where the move puts it: its plane moved along, rigid.js);
// a mirrored mask stays mirrored: the right half leads, the left half follows
function lay(m, pts) {
  const snap = (i, p) => (m.space || isRigid(m, i) || rulePosition(m,i,m.v[i]) ? p.clone() : surfSnap(p).p);
  if (!m.mirror) { m.v = pts.map((p, i) => snap(i, p)); return; }
  const v = pts.map((p) => p.clone());
  m.mir.forEach((j, i) => {
    if (j === i) v[i] = isRigid(m, i) ? pts[i].clone() : m.space ? new pts[i].constructor(0, pts[i].y, pts[i].z) : onMiddle(pts[i]);
    else if (pts[i].x >= pts[j].x) { v[i] = snap(i, pts[i]); v[j] = snap(j, mirrorX(v[i])); }
  });
  m.v = v;
}

// ---------------------------------------------------------------------------------------- G / R / S
export function startObjTransform(kind, axis = null, fromDrag = false) {  // the last two: a gizmo arrow / ring drag
  if (mk.objModal || mk.joinPending) return;
  const ms = chosenMasks(), part = !ms.length && mk.nativePart;
  if (mk.partSaving || (part && (!part.node.visible || kind==='rotate'))) return;
  if (!part && !ms.length) { maskStatus('Erst eine Maske anklicken.', true); return; }
  if (ms.some(m => !m.space) && !ensureSurface()) return;
  const c = part ? part.node.position.clone() : objectCenter(ms);
  const [cx, cy] = screenOf(c);
  const ev = mk.mouse;
  mk.objModal = { kind, part, baseScale:part ? part.node.scale.clone() : null, axis, fromDrag, c, cx, cy, viewAxis:camera.getWorldDirection(new THREE.Vector3()), start: planeHit(ev, c), m0: { clientX: ev.clientX, clientY: ev.clientY },
    a0: Math.atan2(ev.clientY - cy, ev.clientX - cx), d0: Math.max(Math.hypot(ev.clientX - cx, ev.clientY - cy), 12),
    items: ms.map((m) => ({ m, before: snapshot(m), pivot: partPivot(m), orig: m.v.map((p) => p.clone()), planes: (m.planes || []).map((q) => ({ o: q.o.clone(), n: q.n.clone() })) })) };
  controls.enabled = false;
  vp.classList.add('obj-modal');
  if (part && kind==='scale') maskStatus('Gleichmäßig um den Objektursprung skalieren. Enter übernimmt, Esc bricht ab.');
  else if (part) maskStatus('Verschieben in mm. X, Y oder Z sperrt eine Achse. Enter übernimmt, Esc bricht ab.');
  else maskStatus(`${NAME[kind]}: Maus bewegen, X / Y / Z sperrt eine Achse, Klick oder Enter übernimmt, Esc bricht ab.`);
  updateMaskBar();
}
export function objModalMove(ev) {
  const md = mk.objModal;
  if (!md || md.incomplete || mk.partSaving) return;
  md.waitGizmo=false;
  const axis=AXIS[md.axis];
  let f, rotation;
  if (md.kind === 'grab') {
    md.displacement = md.xyz ? displacement(md.xyz)
      : md.exact!=null && axis ? axis.clone().multiplyScalar(md.exact)
      : axis ? axisMove(ev,md.m0,md.c,md.axis) : planeHit(ev,md.c).sub(md.start);
    f = p => p.clone().add(md.displacement);
  } else if (md.kind === 'rotate') {
    rotation=new THREE.Quaternion();
    if (md.xyz) {
      // Extrinsic Blender X, Y, Z. Use the same quaternion for the part axes and cage.
      axes.forEach((a,i)=>rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(AXIS[a],md.xyz[i])));
    } else {
      const delta=Math.atan2(ev.clientY-md.cy,ev.clientX-md.cx)-md.a0;
      md.angle=md.exact ?? delta*(axis && axis.dot(md.viewAxis)<0 ? -1 : 1);
      rotation.setFromAxisAngle(axis || md.viewAxis,md.angle);
    }
    f = p => p.clone().sub(md.c).applyQuaternion(rotation).add(md.c);
  } else {
    md.factor=md.exact ?? Math.hypot(ev.clientX-md.cx,ev.clientY-md.cy)/md.d0;
    f = p => {
      const r=p.clone().sub(md.c);
      if (md.xyz) componentOffset(r,md,1);
      else if (axis) r.addScaledVector(axis,r.dot(axis)*(md.factor-1));
      else r.multiplyScalar(md.factor);
      return r.add(md.c);
    };
  }
  if (md.part) {
    const scale = md.kind==='scale' ? md.xyz?.[0] ?? md.factor : 1;
    md.blocked = !(scale > 0 && Number.isFinite(scale));
    if (!md.blocked) previewPart(md,scale,md.displacement);
    return;
  }
  for (const it of md.items) {
    if (it.planes.length) it.m.planes = it.planes.map((q) => movePlane(q, f));  // rigid faces move as they are
    if (it.pivot) {
      const p = f(it.pivot);
      it.m.object_origin = [p.x, -p.z, p.y];
      if (rotation) {
        // The cage stays in world coordinates. Compose from the gesture's
        // original axes every time, never accumulate pointer samples.
        const [w,x,y,z]=it.before.object_rotation || [1,0,0,0];
        const q=rotation.clone().multiply(new THREE.Quaternion(x,z,-y,w)).normalize();
        it.m.object_rotation=[q.w,q.x,-q.z,q.y];
      }
    }
    lay(it.m, it.orig.map(f));
    mk.dirty.add(it.m.id);
  }
}
function endModal() { mk.objModal = null; controls.enabled = true; vp.classList.remove('obj-modal'); }
export function confirmObjModal() {
  const md = mk.objModal;
  if (!md || md.incomplete || md.invalidField || md.blocked || mk.partSaving) return;
  if (md.waitGizmo) { cancelObjModal(); return; }
  if (md.part) {
    md.confirming=true;
    return commitPart(md,remember,() => {
      if (mk.objModal===md) { endModal(); maskStatus(''); updateMaskBar(); }
    });
  }
  endModal();
  for (const it of md.items) saveMask(it.m);
  remember({ kind: 'net', items: md.items.map((it) => [it.m.id, it.before]) });
  maskStatus(`${NAME[md.kind]}: ${md.items.length === 1 ? `„${md.items[0].m.name}“` : `${md.items.length} Masken`}. Strg+Z macht es rückgängig.`);
  updateMaskBar();
}
export function cancelObjModal() {
  const md = mk.objModal;
  if (!md || mk.partSaving) return false;
  if (md.part) previewPart(md);
  endModal();
  for (const it of md.items) { restore(it.m, it.before); mk.dirty.add(it.m.id); }
  maskStatus('Abgebrochen.');
  updateMaskBar();
  return true;
}
export function objModalKey(e) {  // true = handled
  const md = mk.objModal;
  if (!md || mk.partSaving) return false;
  const k = e.key.toLowerCase();
  if (md.part && (k==='r' || (md.kind==='scale' && ['x','y','z'].includes(k)))) return true;
  if (e.key === 'Escape') cancelObjModal();
  else if (md.fromDrag || md.invalidField) return true;
  else if (e.key === 'Enter' || e.code==='NumpadEnter') confirmObjModal();
  else if (enterNumber(md,e,md.kind!=='grab' || !!md.axis)) objModalMove(mk.mouse);
  else if (k === 'x' || k === 'y' || k === 'z') {
    if (md.xyz) clearNumber(md);
    md.axis = md.axis === k ? null : k;
    if (!md.axis && md.kind==='grab') clearNumber(md);
    objModalMove(mk.mouse);
  }
  else if ((k === 'g' || k === 'r' || k === 's') && !e.ctrlKey && !e.altKey) {  // switch the action, as in Blender
    if (md.part) previewPart(md);
    const items = md.items;
    for (const it of items) restore(it.m, it.before);
    endModal();
    startObjTransform({ g: 'grab', r: 'rotate', s: 'scale' }[k]);
    mk.objModal.items.forEach((it, i) => { it.before = items[i].before; });
  }
  return true;
}

// ------------------------------------------------------------------------------------- mirror across X
export function mirrorChosen() {
  if (mk.joinPending) return;
  const ms = chosenMasks();
  if (!ms.length) { maskStatus('Erst eine Maske anklicken.', true); return; }
  if (ms.some(m => !m.mirror && !m.space) && !ensureSurface()) return;
  const items = [];
  for (const m of ms) {
    if (m.mirror) continue;  // a mirrored mask is its own mirror image already
    items.push([m.id, snapshot(m)]);
    const pivot = partPivot(m);
    if (pivot) {
      m.object_origin = [-pivot.x,-pivot.z,pivot.y];
      if (m.object_rotation) {
        const [w,x,y,z]=m.object_rotation;
        m.object_rotation=[w,x,-y,-z]; // reflect the frame, preserve handedness
      }
    }
    m.v = m.v.map((p, i) => (m.space || isRigid(m, i) || rulePosition(m,i,p) ? mirrorX(p) : surfSnap(mirrorX(p)).p));
    if (m.planes?.length) m.planes = m.planes.map(mirrorPlane);
    m.faces = m.faces.map(f => copyGroup(f,f.slice().reverse()));  // the faces keep looking outward
    trackMods(m);  // same points, same edges: the bevels stay where they are
    mk.dirty.add(m.id);
    saveMask(m);
  }
  if (!items.length) { maskStatus('Diese Maske ist schon gespiegelt (Spiegeln an).'); return; }
  remember({ kind: 'net', items });
  maskStatus(`An X gespiegelt: ${items.length === 1 ? `„${maskById(items[0][0]).name}“` : `${items.length} Masken`}.`);
}

// ------------------------------------------------------------------------------------------ duplicate
async function createLike(m, extra = {}) {
  const body = { object_origin:m.object_origin, object_rotation:m.object_rotation, folder: m.folder, name: suggestCopyName(m), color: m.color, mirror: m.mirror,
    verts: m.form_rules || m.space || m.smooth || m.cutVerts?.size ? m.v.map(p => [p.x, -p.z, p.y]) : m.v.map(toBlender), cut_verts: [...(m.cutVerts || [])], faces: m.faces, wires:m.wires, face_groups: groupIds(m), space:m.space, mir: m.mir, ...rigidBody(m), ...modsBody(m), ...extra };  // a copy keeps its rigid faces and bevels
  const res = await api('/api/masks', { method: 'POST', body: JSON.stringify(body) });
  const had = maskById(res.id);  // a reload while the request ran may have brought it in already: one object only
  const out = had ? Object.assign(had, fromServer(res)) : fromServer(res);
  if (!had) mk.list.push(out);
  mk.dirty.add(out.id);
  if (res.blender_warning) showError(res.blender_warning);
  return out;
}
function suggestCopyName(m, folder = m.folder) {
  const taken = new Set(mk.list.filter((x) => x.folder === folder).map((x) => x.name.toLowerCase()));
  if (!taken.has(m.name.toLowerCase())) return m.name;
  const base = m.name.replace(/\.\d{3}$/, '');
  for (let k = 1; ; k++) { const n = `${base}.${String(k).padStart(3, '0')}`; if (!taken.has(n.toLowerCase())) return n; }
}
export async function duplicateChosen() {
  if (mk.joinPending) return;
  const ms = chosenMasks();
  if (!ms.length) { maskStatus('Erst eine Maske anklicken.', true); return; }
  try {
    await mk.saving;
    const copies = [];
    for (const m of ms) copies.push(await createLike(m));
    mk.objSel = new Set(copies.map((c) => c.id));
    mk.active = copies[copies.length - 1].id;
    for (const m of mk.list) mk.dirty.add(m.id);
    remember({ kind: 'created', ids: copies.map((c) => c.id) });
    renderFolders();
    startObjTransform('grab');  // Blender moves the copy right away; Esc leaves it where the original is
  } catch (err) { maskStatus(err.message, true); }
}

// --------------------------------------------------------------------------------- join (Ctrl+J)
async function dropMask(m) {  // delete without asking (the step can be undone with Ctrl+Z)
  await api(`/api/masks/${m.id}`, { method: 'DELETE' });
  mk.list = mk.list.filter((x) => x.id !== m.id);
  mk.objSel.delete(m.id);
  if (mk.active === m.id) mk.active = null;
  mk.history.delete(m.id);
  mk.dirty.add(m.id);
}
export async function joinChosen() {
  if (mk.joinPending) return;
  const ms = chosenMasks();
  const target = ms.find(m => m.id === mk.active) || ms[0];
  if (ms.length < 2 || !target) { maskStatus('Strg+J verbindet mindestens zwei gewählte Masken (Umschalt+Klick wählt dazu).', true); return; }
  if (ms.some(m=>m.edit_guard)) { maskStatus('Vor dem Verbinden den Geometrieschutz der Teile aufheben.',true); return; }
  mk.joinPending = new Set(ms.map(m => m.id));
  updateMaskBar();
  try {
    await awaitMaskSaves(ms.map(m => m.id));
    if (ms.some(m => maskById(m.id) !== m)) throw new Error('The mask selection changed. Select the masks again.');
    const others = ms.filter(m => m !== target);
    const before = snapshot(target);
    const groups = joinedGroups(target, others);
    const into = {...target};
    restore(into, before);
    const welded = appendMasks(into, others);
    readGroups(into, groups);
    trackMods(into);
    if (into.mirror) autoPair(into);
    const body = prepareMaskSave(into, {}, {draft: true});
    if (!body) return;
    const revisions = Object.fromEntries(ms.map(m => [m.id,m.changed || m.created]));
    const result = await api('/api/masks/join', {method:'POST',body:JSON.stringify({
      target:target.id, revisions, changes:JSON.parse(body),
    })});
    if (result.id !== target.id || !result.changed || result.changed === revisions[target.id]) {
      throw new Error('Could not confirm the joined mask revision.');
    }
    const removed = new Set(others.map(m => m.id));
    mk.list = mk.list.filter(m => !removed.has(m.id)).map(m => m.id === target.id ? fromServer(result) : m);
    mk.objSel = new Set([target.id]);
    mk.active = target.id;
    resetJoinedEdits(mk.joinPending);
    remember({ kind: 'join', target: target.id, revision: result.changed, ids: [...mk.joinPending] });
    renderFolders();
    updateMaskBar();
    if (result.blender_warning) maskStatus(result.blender_warning, true);
    else maskStatus(`${ms.length} Masken zu „${target.name}“ verbunden${welded ? `, ${welded} eingerastete Punkte zusammengelegt` : ''}.`);
  } catch (err) {
    await loadMasks();
    if (maskById(target.id) !== target && ms.some(m => !maskById(m.id))) {
      // Lost acknowledgement: a fresh server list supersedes the old snapshots.
      // Do not let an earlier object transform restore just the pre-join target.
      resetJoinedEdits(mk.joinPending);
      mk.objUndo = mk.objUndo.filter(step => !step.items?.some(([id]) => mk.joinPending.has(id))
        && !step.ids?.some(id => mk.joinPending.has(id)) && !mk.joinPending.has(step.target));
    }
    maskStatus(err.message, true);
  } finally {
    mk.joinPending = null;
    updateMaskBar();
  }
}

function resetJoinedEdits(ids) {
  mk.joinEpoch = (mk.joinEpoch || 0) + 1;
  for (const id of ids) {
    mk.dirty.add(id);
    mk.history.delete(id);
    mk.future.delete(id);
  }
}

function appendMasks(into, others) {
  const at = new Map();
  into.v.forEach((p, i) => { if (!into.cutVerts?.has(i)) at.set(pkey(p), i); });  // points snapped together become one point
  let welded = 0;
  for (const o of others) {
    const map = o.v.map((p, i) => {
      const key = pkey(p);
      if (!o.cutVerts?.has(i) && at.has(key)) { welded++; return at.get(key); }
      into.v.push(p.clone());
      into.mir.push(into.v.length - 1);
      if (!o.cutVerts?.has(i)) at.set(key, into.v.length - 1);
      return into.v.length - 1;
    });
    const startFace = into.faces.length;
    for (const f of o.faces) into.faces.push(f.map((i) => map[i]));
    if (o.cutVerts?.size) {
      into.cutVerts ||= new Set();
      for (const i of o.cutVerts) into.cutVerts.add(map[i]);
    }
    if (o.form_rules) {
      into.form_rules = structuredClone(into.form_rules || { free: [], planes: [], lines: [] });
      into.form_rules.free.push(...o.form_rules.free.map(i => startFace+i));
      into.form_rules.planes.push(...o.form_rules.planes.map(p => p.map(i => startFace+i)));
      into.form_rules.lines.push(...o.form_rules.lines.map(line => line.map(i => map[i])));
    }
    adoptRigid(into, o, map);
    for (const mod of o.modifiers || []) {  // the joined mask's bevels come along
      const edges = mod.edges.map(([a, b]) => [map[a], map[b]]).filter(([a, b]) => a !== b);
      if (edges.length) (into.modifiers ||= []).push({ ...mod, edges });
    }
    if (o.smooth) {  // its points with the binding "Glatt" (smoothbind.js) stay smooth
      into.smooth ||= { mm: o.smooth.mm, iter: o.smooth.iter, points: [] };
      into.smooth.points = [...new Set([...into.smooth.points, ...o.smooth.points.map((i) => map[i])])].sort((a, b) => a - b);
    }
  }
  return welded;
}

// --------------------------------------------------------------------------------- M: move to a folder
export function openFolderMenu() {
  const ms = chosenMasks();
  const menu = $('maskFolderMenu');
  if (!ms.length) { maskStatus('Erst eine Maske anklicken.', true); return; }
  if (!menu.hidden) { menu.hidden = true; return; }
  const head = document.createElement('div');
  head.className = 'fmhead';
  head.textContent = ms.length === 1 ? `„${ms[0].name}“ verschieben nach` : `${ms.length} Masken verschieben nach`;
  const path = (f) => { const out = []; for (let x = f; x; x = folderById(x.parent)) out.unshift(x.name); return out.join(' / '); };
  const items = fold.list.map((f) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.textContent = path(f);
    b.addEventListener('click', () => { menu.hidden = true; moveToFolder(ms, f.id); });
    return b;
  });
  menu.replaceChildren(head, ...items);
  const btn = $('objFolder').getBoundingClientRect();
  const box = vp.getBoundingClientRect();
  menu.style.left = `${btn.left - box.left}px`;
  menu.style.top = `${Math.max(8, btn.bottom - box.top + 6)}px`;
  menu.hidden = false;
  items[0]?.focus();
}
async function moveToFolder(ms, fid, record = true) {
  const back = [];
  for (const m of ms) {
    if (m.folder === fid) continue;
    try {
      const previous = [m.id, m.folder, m.name];
      if (!await patchMask(m, { folder: fid, name: suggestCopyName(m, fid) })) continue;
      back.push(previous);
      fold.collapsed.delete(fid);
    } catch (err) { showError(err.message); }
  }
  if (record && back.length) remember({ kind: 'folder', back });
  renderFolders();
  updateMaskBar();
  if (record && back.length) maskStatus(`Nach „${folderById(fid)?.name}“ verschoben.`);
}
document.addEventListener('pointerdown', (e) => {
  const menu = $('maskFolderMenu');
  if (!menu.hidden && !menu.contains(e.target) && e.target !== $('objFolder')) menu.hidden = true;
}, true);
$('maskFolderMenu').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.stopPropagation(); $('maskFolderMenu').hidden = true; }
});

// ------------------------------------------------------------------------------------- Ctrl+Z here
export async function undoObj() {
  if (mk.joinPending) return;
  if (mk.partSaving) return;
  if (mk.objUndo.at(-1)?.kind==='part') return partHistory(false,updateMaskBar);
  if (mk.objUndo.at(-1)?.kind==='clipboard') return hooks.undoPaste(mk.objUndo.at(-1));
  const step = mk.objUndo.pop();
  if (!step) { maskStatus('Nichts mehr rückgängig zu machen.'); return; }
  try {
    if (step.kind === 'net') {
      for (const [id, snap] of step.items) { const m = maskById(id); if (m) { restore(m, snap); mk.dirty.add(id); saveMask(m); } }
    } else if (step.kind === 'created') {
      await mk.saving;
      for (const id of step.ids) { const m = maskById(id); if (m) await dropMask(m); }
    } else if (step.kind === 'folder') {
      for (const [id, folder, name] of step.back) {
        const m = maskById(id);
        if (!m) continue;
        if (!await patchMask(m, { folder, name })) { remember(step); return; }
      }
    } else if (step.kind === 'join') {
      mk.joinPending = new Set(step.ids);
      try {
        await awaitMaskSaves(step.ids);
        const result = await api('/api/masks/join/undo', {method:'POST',
          body:JSON.stringify({target:step.target, revision:step.revision})});
        if (!step.ids.every(id => result.masks?.some(m => m.id === id))) throw new Error('Incomplete join undo.');
        mk.list = mk.list.filter(m => !mk.joinPending.has(m.id)).concat(result.masks.map(fromServer));
        resetJoinedEdits(step.ids);
        mk.objSel = new Set(step.ids);
        mk.active = step.target;
        if (result.blender_warning) showError(result.blender_warning);
      } catch (err) {
        await loadMasks();
        if (!step.ids.every(id => maskById(id))) remember(step);
        throw err;
      } finally {
        mk.joinPending = null;
        updateMaskBar();
      }
    }
  } catch (err) { showError(err.message); return; }
  for (const m of mk.list) mk.dirty.add(m.id);
  renderFolders();
  updateMaskBar();
  maskStatus('Rückgängig gemacht.');
}
