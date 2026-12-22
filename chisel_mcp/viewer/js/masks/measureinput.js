// SPDX-License-Identifier: AGPL-3.0-or-later
import { aids, unitRatio } from './rulerstate.js';
// Copyright (C) 2026 danny and Chisel contributors
// Numeric keystrokes for the current transform. Inset keeps its existing number parser.
// Free faces need no projection in space. Keep numeric input off for protected
// points and when a changing proportional radius could reach a plane or chain.
function rulesAllowNumber(md) {
  const {planes,lines}=md.m.form_rules;
  // Free-face annotations survive ordinary polygon edits. They constrain no points.
  if (md.kind==='grab') return !planes.length && !lines.length;
  if (md.kind!=='scale' && md.kind!=='rotate') return false;
  if (!planes.length && !lines.length) return true;
  if (md.influence || !md.idx?.length) return false;
  const moving=new Set(md.idx);
  const touches=ids=>ids.some(i=>moving.has(i));
  return !planes.some(p=>p.some(i=>touches(md.m.faces[i]))) && !lines.some(touches);
}

export function editableMeasure(md, row=false) {
  const m=md?.m;
  if (!m?.space || !m.grouped || m.mirror || (m.form_rules && !rulesAllowNumber(md)) || m.smooth || m.straight ||
      m.rigid?.some(i=>i>=0) || md.fromDrag || md.reference || md.follow ||
      md.pickingBase || md.pickingPlane || md.pickingDirection || md.confirming) return false;
  return md.kind==='scale' || md.kind==='rotate' || (md.kind==='grab' && (row || !!md.axis)) ||
    (md.kind==='extrude' && !!(md.axis || md.normal));
}

export function clearNumber(md) {
  md.xyz=null;
  md.entry=null;
  md.exact=null;
  md.incomplete=false;
}

export function enterNumber(md,e,allowed=editableMeasure(md)) {
  if (!allowed || e.ctrlKey || e.altKey || e.metaKey) return false;
  // Some OS/browser combinations report Home/End, arrows or Delete for the
  // same physical keys with NumLock off. Only a numeric edit owns these codes.
  const pad= /^Numpad(\d|Decimal|Comma|Subtract|Add)$/.exec(e.code);
  const nav=e.location===3 ? {Insert:'0',End:'1',ArrowDown:'2',PageDown:'3',ArrowLeft:'4',
    Clear:'5',ArrowRight:'6',Home:'7',ArrowUp:'8',PageUp:'9',Delete:'.'}[e.key] : null;
  const k=pad ? ({Decimal:'.',Comma:',',Subtract:'-',Add:'+'}[pad[1]] ?? pad[1]) : nav ?? e.key;
  let text=md.entry || '';
  if (!text) md.sign=md.kind==='extrude' && md.distance<0 ? -1 : 1;
  if (/^[0-9]$/.test(k)) {
    if (text.length>=12) return true;
    text=(text==='0'?'':text)+k;
  } else if (k===',' || k==='.') {
    if (!text.includes('.')) text+='.';
  } else if ((k==='-' || k==='+') && (!md.influence || md.kind==='rotate') && md.kind!=='scale') {
    md.sign=k==='-'?-1:1;
    text=text || '0';
  } else if (k==='Backspace' && text) {
    text=text.slice(0,-1);
    if (!text) { clearNumber(md); return true; }
  } else return false;
  md.xyz=null;
  md.entry=text;
  const value=Number(text);
  const scale=md.kind==='scale';
  md.incomplete=!Number.isFinite(value) || (scale && value<=0) ||
    (md.kind==='extrude' && value<.00001*unitRatio());
  md.exact=md.incomplete ? null : md.sign*value/(scale?1:md.kind==='rotate'?180/Math.PI:md.part?1000:unitRatio());
  return true;
}
