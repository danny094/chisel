// SPDX-License-Identifier: AGPL-3.0-or-later
import { projectSnap, aids } from './rulerstate.js';
import { numberText } from './rulermath.js';
// Copyright (C) 2026 danny and Chisel contributors
import { mk } from '../scene.js';
import { followSurface } from './surfacefollow.js';
import { carriedPoints } from './planecarry.js';
import { displacement } from './components.js';
import { AXIS } from './axis.js';
import { checkShape, rulePosition } from './formrules.js';
import { planeOf, toPlane } from './rigid.js';
import { isMid, mirrorX, onMiddle, surfSnap } from './surface.js';
import { inPlane, perpendicularReference } from './transformplane.js';
import { pickTarget, snapDelta, targetField } from './transformtarget.js';
import { transformPreview } from './transformpreview.js';
import { smoothPoint } from './smoothbind.js';

export const translating = md => md?.kind === 'grab' || md?.kind === 'extrude';
const magnet = () => document.getElementById('transformMagnet').checked;
const kind = () => document.getElementById('transformTarget').value;
const status = () => document.getElementById('transformFeedback');
const tolerance = 1e-5; // metres; allow BVH floating-point noise
// stored cage coordinates are rounded to 0.1 mm per axis, so a mask point sits up to this far beside the model;
// landing exactly on such a point (the magnet's target, or the mirror partner's twin) must not count as leaving it
const ROUNDED = Math.sqrt(3) * 0.00005 + 1e-6;

export function canFollow(md) {
  if (md.influence || md.kind !== 'grab' || md.fromDrag || mk.selMode !== 'v' || mk.selPts.size !== 1 || md.idx.length !== 1) return false;
  const {m} = md, i = md.idx[0];
  if (m.space || (m.mirror && (m.mir[i] !== i || isMid(m,i)))) return false;  // "Frei im Raum": nothing to follow
  const rules = m.form_rules;
  return !planeOf(m,i) && !rules?.lines.some(line => line.includes(i)) &&
    !rules?.planes.some(patch => patch.some(fi => m.faces[fi]?.includes(i))) &&
    !rules?.free.some(fi => m.faces[fi]?.includes(i));
}

function init(md) {
  if (md.initial) return;
  md.initial = new Map();
  if (md.source) md.sourceIndex = new Map(md.source);  // extrude region: each copy keeps its original's binding
  else if (md.ex) {
    const {a,b,a2,b2} = md.ex;
    md.sourceIndex = new Map([[a2,a],[b2,b]]);
    if (md.m.mirror) {
      for (const [i,src] of [[a2,a],[b2,b]]) {
        if (md.m.mir[i] !== i) md.sourceIndex.set(md.m.mir[i],md.m.mir[src]);
      }
    }
  }
  for (const [i] of md.influence?.neighbours || []) {
    md.initial.set(i,md.before.v[i]);
    if (md.m.mirror) md.initial.set(md.m.mir[i],md.before.v[md.m.mir[i]]);
  }
  for (const i of md.idx) {
    md.initial.set(i,md.m.v[i].clone());
    if (md.m.mirror) md.initial.set(md.m.mir[i],md.m.v[md.m.mir[i]].clone());
  }
}
function reset(md) { for (const [i,p] of md.initial) md.m.v[i].copy(p); }
function bound(md,i,p) {
  const {m} = md;
  const src = md.sourceIndex?.get(i) ?? i;
  if (m.mirror && isMid(m,i)) return smoothPoint(m,src,p) || onMiddle(p);
  const q = planeOf(m,src);
  return rulePosition(m,src,p) || (q ? toPlane(q,p) : modelPoint(md,i,p));
}
// the model a point is bound to: the smoothed one for the binding "Glatt" (smoothbind.js), else the model itself
function modelPoint(md,i,p) {
  const src = md.sourceIndex?.get(i) ?? i;
  return smoothPoint(md.m,src,p) || surfSnap(p).p;
}

// G/E with an axis: the point goes back onto the model sideways only, so its coordinate along the axis stays
// exactly where the move (or the magnet) put it and a whole edge arrives level. Where the model offers no place at
// that height (pulling Z across a floor), the nearest model point as before.
function onModelAlong(p,axis,snap) {
  const h = p.dot(axis);
  let q = p.clone();
  for (let k = 0; k < 64; k++) {
    const s = snap(q);
    const next = s.addScaledVector(axis,h - s.dot(axis));
    const step = next.distanceTo(q);
    q = next;
    if (step < 1e-8) break;
  }
  return snap(q).distanceTo(q) <= tolerance ? q : null;
}

function organic(md,i,p) {  // bound to the model itself (not free, not in a plane or chain)
  const {m} = md;
  const src = md.sourceIndex?.get(i) ?? i;
  return !rulePosition(m,src,p) && !planeOf(m,src);
}

function bindingName(md,i) {
  const {m} = md;
  const src = md.sourceIndex?.get(i) ?? i;
  if (m.mirror && isMid(m,i)) return 'Spiegelmitte';
  if (m.form_rules?.lines.some(line => line.includes(src))) return 'geschützte gerade Kante';
  if (planeOf(m,src) || m.form_rules?.planes.some(patch => patch.some(fi => m.faces[fi]?.includes(src))))
    return 'geschützte Ebene';
  return 'An Main Mesh';
}

// Older cage coordinates are rounded to 0.1 mm on each axis. Permit a
// tangential axis drag to retain that original rounding error, including its
// direction. A displacement away from the surface still fails the binding.
function keepsSurfaceOffset(md,i,error) {
  if (md.kind !== 'grab' || (!md.axis && !md.reference)) return false;
  md.surfaceOffsets ||= new Map();
  if (!md.surfaceOffsets.has(i)) {
    const p = md.initial.get(i);
    md.surfaceOffsets.set(i,surfSnap(p).p.sub(p));
  }
  const old = md.surfaceOffsets.get(i);
  return old.length() <= Math.sqrt(3)*.00005 + 1e-7 && old.distanceTo(error) < 1e-7;
}

// Where the mirror partner of a moved point goes. A scan is never exactly symmetric: the mirror image of a point on
// the model floats a little over or under the other side, and the binding check vetoed every move ("Bewegung
// gesperrt · An Main Mesh"), so snapping seemed to ignore the mirror side. A partner bound to the model is laid onto
// the model on its own side instead; while the magnet holds a target, it also lands on the matching point there
// (the target's mirror twin, or any point within a few millimetres), like the moved point does on its side.
function partnerAt(md,j,q,target,project) {
  if (project || bindingName(md,j) !== 'An Main Mesh' || !organic(md,j,q)) return q;
  const on = modelPoint(md,j,q);
  if (!target) return on;
  md.fields ||= new Map();
  if (!md.fields.has('point')) md.fields.set('point',targetField(md,'point'));
  const reach = (mk.surface?.r || 1) * 0.004;
  let best = null; let bd = reach;
  for (const el of md.fields.get('point')) {
    const dd = el.p.distanceTo(on);
    if (dd < bd) { bd = dd; best = el.p; }
  }
  return best && bound(md,j,best).distanceTo(best) <= ROUNDED ? best.clone() : on;
}

export function moveTransform(md,ev,mouseDelta) {
  init(md);
  md.draftHit=null;
  reset(md); // all rules see the same unmodified cage
  const axis = AXIS[md.axis];
  const enabled = !md.xyz && md.exact == null && !md.follow && (magnet() !== !!ev.ctrlKey);
  status().hidden = false;
  if (md.pickingPlane) {
    const hit = pickTarget(md,ev,'plane',true);
    md.planeCandidate = hit?.ref;
    status().textContent = hit ? 'In dieser Ebene · Referenz mit Klick / Enter wählen' : 'Auf eine plane Gitterfläche zeigen';
    transformPreview(md.c,md.c,hit?.p,null,null,false,hit?.ref);
    return;
  }
  if (md.pickingDirection) {
    const hit = pickTarget(md,ev,'direction',true);
    const candidate = perpendicularReference(hit,md.reference.normal);
    md.directionCandidate = candidate.error ? null : candidate;
    status().textContent = '90° zur Kante · '+(candidate.error || 'Referenz mit Klick / Enter wählen');
    transformPreview(md.base || md.c,md.base || md.c,null,null,candidate.direction,!!candidate.error,md.reference,hit);
    return;
  }
  const drafting=projectSnap(md,mouseDelta);
  const atPlaneStart = md.reference && ev.clientX === md.planeX && ev.clientY === md.planeY;
  const target = drafting?.kind==='guide' ? null : (md.pickingBase || (enabled && !atPlaneStart)) ? pickTarget(md,ev,kind(),md.pickingBase) : null;
  const source = (!md.follow && md.base) || (target ? md.orig.reduce((best,p) =>
    p.distanceToSquared(target.p) < best.distanceToSquared(target.p) ? p : best) : md.c);
  if (md.pickingBase) {
    md.candidate = target?.p;
    status().textContent = 'Bezugspunkt wählen · Klick / Enter';
    transformPreview(source,target?.p || source,target?.p,null,null,false);
    return;
  }
  const direction = md.perpendicular?.direction || (!axis && !md.reference ? md.normal : null);
  let d = target ? snapDelta(source,target,direction || axis) : mouseDelta;
  if (direction && !target) d = d.clone().projectOnVector(direction);
  if (md.exact != null && (direction || axis)) d=(direction || axis).clone().multiplyScalar(md.exact);
  if (md.xyz) d = displacement(md.xyz);
  const snap=!target && drafting;
  if (snap) d=displacement(['x','y','z'].map(key=>snap.values[key]??0));
  let conflict = '';
  if (md.follow) {
    const hit = axis ? followSurface(mk.surface,md.orig[0],d) : {error:'Zugrichtung X/Y/Z wählen'};
    if (hit.error) conflict = hit.error;
    else d = hit.point.clone().sub(md.orig[0]);
  } else if (md.reference) {
    if (!direction) d = inPlane(d,md.reference.normal,target?.edge);
  } else if (!axis && !target && !snap) {
    // Keep freehand motion on the bound surface. The closest driver supplies one
    // translation for the entire selection. Incompatible bindings veto the move.
    const p = md.orig[0];
    d = bound(md,md.idx[0],p.clone().add(d)).sub(p);
  }
  // An axis lock is a pull direction, like Blender's G X with face projection:
  // each organic or middle point lands back on the model. Only hard rules
  // (protected planes and straight edges) still veto the move.
  const project = Boolean(axis) && !md.follow && !md.reference && !direction;
  const carried = axis ? carriedPoints(md) : new Map();  // whole planes / chains travel along (planecarry.js)
  const positions = new Map();
  function stage(i,p) {
    if (carried.has(i)) {
      if (carried.get(i)(p) > tolerance && !conflict) conflict = 'geschützte Ebene';
      if (positions.has(i) && positions.get(i).distanceTo(p) > tolerance) conflict = 'Spiegelung';
      positions.set(i,p);
      return p;
    }
    const b = bound(md,i,p);
    const name = bindingName(md,i);
    if (project && name === 'An Main Mesh') p = (organic(md,i,p) && onModelAlong(p,axis,q => modelPoint(md,i,q))) || b;
    else if (project && name === 'Spiegelmitte') p = b;
    else if (b.distanceTo(p) > (target ? ROUNDED : tolerance) && !conflict) {
      if (name !== 'An Main Mesh' || !keepsSurfaceOffset(md,i,b.clone().sub(p))) conflict = name;
    }
    if (positions.has(i) && positions.get(i).distanceTo(p) > tolerance) conflict = 'Spiegelung';
    positions.set(i,p);
    return p;
  }
  md.idx.forEach((i,k) => {
    if (md.fixed?.(i)) { positions.set(i,md.orig[k].clone()); return; }
    const p = stage(i,md.orig[k].clone().add(d));
    if (md.m.mirror && md.m.mir[i] !== i) stage(md.m.mir[i],partnerAt(md,md.m.mir[i],mirrorX(p),target,project));
  });
  for (const [i,w] of md.weights || []) {
    if (md.fixed?.(i)) continue;
    let p = md.initial.get(i).clone().addScaledVector(d,w);
    if (!axis && !md.reference && !direction) p = bound(md,i,p);
    p = stage(i,p);
    if (md.m.mirror && md.m.mir[i] !== i) stage(md.m.mir[i],partnerAt(md,md.m.mir[i],mirrorX(p),null,project));
  }
  if (!conflict && md.m.form_rules) {
    try { checkShape(md.m,md.m.form_rules,md.m.v.map((p,i) => positions.get(i) || p)); }
    catch (err) { conflict = err.message; }
  }
  if (snap && !conflict && md.idx.some((i,k)=>positions.get(i).distanceTo(md.orig[k].clone().add(d))>1e-9))
    conflict='Formregel';
  const blocked = Boolean(conflict);
  if (!blocked && snap) md.draftHit=snap;
  if (!blocked) for (const [i,p] of positions) md.m.v[i].copy(p);
  md.blocked = blocked;
  const baseName = md.base ? 'Eigener Bezug' : 'Closest';
  // Closest is a real driver. A custom base follows its closest driver; the
  // default group centre follows the mean applied displacement of the drivers.
  const driver = md.orig.reduce((best,p,k) => p.distanceToSquared(source) < md.orig[best].distanceToSquared(source) ? k : best,0);
  const end = source.clone();
  if (!blocked) {
    if (source === md.c && !target && !md.base) {
      md.idx.forEach((i,k) => end.addScaledVector(positions.get(i).clone().sub(md.orig[k]),1/md.idx.length));
    } else end.add(positions.get(md.idx[driver])).sub(md.orig[driver]);
  }
  if (md.kind === 'grab') md.displacement = end.clone().sub(source);
  if (md.m.space && md.m.grouped && (direction || axis)) {
    md.distance=end.clone().sub(source).dot(direction || axis);
    md.measureEnd=md.c.clone().add(end).sub(source);
  } else md.measureEnd=null;
  const miss = target && !blocked ? end.distanceTo(target.p) : 0;
  const missText = miss > 1e-6 ? `Abstand zum Ziel: ${(miss*1000).toFixed(2).replace('.', ',')} mm` : '';
  const depth = md.depthDrag && !target ? `Maus ↑/↓ · ${(1000*d.dot(axis)).toFixed(3)} mm` : '';
  if (md.follow) {
    status().textContent = ['Der Oberfläche folgen',md.axis && 'Zugrichtung '+md.axis.toUpperCase(),
      'Magnet pausiert',conflict && 'Bewegung gesperrt · '+conflict].filter(Boolean).join(' · ');
  } else status().textContent = blocked ? `Bewegung gesperrt · ${conflict}` :
    [enabled ? 'Magnet an' : 'Magnet aus',baseName,md.reference && 'In dieser Ebene',md.perpendicular && '90° zur Kante',md.axis?.toUpperCase(),depth,missText].filter(Boolean).join(' · ');
  if (md.draftHit) {
    const en=window.chiselLang==='en';
    const to=snap.kind==='guide'?snap.key.toUpperCase()+' '+numberText(snap.mm,aids.unit,en)+' '+aids.unit:
      (en?'Grid':'Raster');
    status().textContent=(en?'Centre snapped · ':'Mitte eingerastet · ')+to;
  }
  transformPreview(source,end,target?.p,md.axis,direction || axis,blocked,direction && md.reference,md.perpendicular);
}

export function acceptBase(md) {
  if (!md.candidate) return false;
  md.base = md.candidate.clone();
  md.pickingBase = false;
  md.candidate = null;
  return true;
}
