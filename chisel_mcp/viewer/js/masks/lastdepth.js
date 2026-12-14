// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Only the immediately preceding, uncomplicated normal extrusion can be adjusted.
// Retain its original undo step. Never replay E or rebuild topology.
export function lastExtrusion(md,merged) {
  const m=md.m;
  if (md.kind!=='extrude' || !md.normal || md.axis || !md.distance || !m.space || !m.grouped ||
      merged || md.reference || m.mirror || m.form_rules || m.straight ||
      m.smooth || m.cutVerts?.size || m.rigid?.some(i=>i>=0)) return null;
  const step={m,before:md.before,axis:md.normal.clone(),distance:md.distance,
    ids:md.idx.slice(),original:md.orig.map(p=>p.clone()),faces:m.faces,vertices:m.v};
  return matches(step) ? step : null;
}

function matches(s) {
  return s.ids.every((id,i)=>s.m.v[id]?.distanceToSquared(
    s.original[i].clone().addScaledVector(s.axis,s.distance))<1e-18);
}

export function currentExtrusion(mk,m) {
  const s=mk.lastExtrusion;
  return s && s.m===m && s.vertices===m.v && s.faces===m.faces &&
    mk.history.get(m.id)?.at(-1)===s.before && !mk.pending && !m.unsavedEdit &&
    !mk.modal && !mk.drag && !mk.creating && !mk.joinPending?.has(m.id) && mk.tool==='edit' ? s : null;
}

export function reviseDistance(mk,m,s,mm) {
  if (!s || currentExtrusion(mk,m)!==s || !matches(s) || !Number.isFinite(mm) ||
      Math.abs(mm)<.01 || Math.abs(mm)>1e9 || Math.sign(mm)!==Math.sign(s.distance)) return false;
  s.distance=mm/1000;
  s.ids.forEach((id,i)=>m.v[id].copy(s.original[i]).addScaledVector(s.axis,s.distance));
  mk.dirty.add(m.id);
  return true;
}
