// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- Sculpt mode settings and the undo steps (one copy of all positions per stroke, the last 30 kept)
import { restoreCoverage } from './fixed-crease.js';
import { $, hooks } from '../core.js';
import { protection, clearProtection } from './brushmask.js';
import { refresh, sm } from './mesh.js';

const KEEP = 30;
let saved = {};
try { saved = JSON.parse(localStorage.getItem('chisel-sculpt') || '{}'); } catch { /* storage blocked */ }

import { createProfiles } from './profiles.js';
export const profiles = createProfiles(saved);
export const sc = {
  get profile() { return profiles.get(this.tool); },
  get radius() { return this.profile.radius; },
  set radius(v) { this.profile.radius=v; },
  get strength() { return this.profile.strength; },
  set strength(v) { this.profile.strength=v; },
  get sub() { return this.profile.sub; },
  set sub(v) { this.profile.sub=v; },
  on: false, busy: false, dirty: false,
  tool: saved.tool || 'draw',
  mirror: saved.mirror ?? true,      // X symmetry in the object's own space
  resolution: saved.resolution || 128, // Remesh: voxels along the longest side
  details: saved.details ?? true,    // Remesh: pull the new net onto the old surface
  undo: [],
  lost: false,                       // older steps fell off the undo list: undoing all is not the start
  setRadius(px) { sc.radius = Math.round(Math.min(400, Math.max(4, px))); remember(); sc.onChange?.(); },
};

export function remember() {
  profiles.save();
  try {
    localStorage.setItem('chisel-sculpt', JSON.stringify({ tool: sc.tool, radius: sc.radius, strength: sc.strength, mirror: sc.mirror,
      resolution: sc.resolution, details: sc.details }));
  } catch { /* storage blocked */ }
}

export function pushUndo(maskOnly=false, before=null) {
  if (!sm.pos) return;
  sc.joinRedo=null;
  sc.undo.push(maskOnly ? {maskOnly:true,bits:sm.mask?.bits.slice(),visible:sm.mask?.tint.visible} : (before ?? sm.pos.slice()));
  if (sc.undo.length > KEEP && !sc.undo.shift().maskOnly) sc.lost = true;
  sc.onChange?.();
}

export function undo() {
  if(sc.undo.at(-1)?.kind==='join')return hooks.swapJoin(sc.undo.at(-1),'undo');
  if (sc.undo.at(-1)?.kind==='clipboard') return hooks.undoPaste(sc.undo.at(-1));
  const last = sc.undo.pop();
  if (!last || !sm.pos) return false;
  if (last.maskOnly) {
    if (!last.bits) clearProtection(sm);
    else {
      const mask=protection(sm);
      mask.bits.set(last.bits);
      mask.attr.clearUpdateRanges?.();
      mask.attr.needsUpdate=true;
      mask.tint.visible=last.visible;
    }
  } else {
    if (sm.fixed && !restoreCoverage(sm.fixed, last)) sm.fixed = null;
    sm.pos.set(last);
    refresh();
    sc.dirty=sc.undo.some(step=>!step.maskOnly && step.kind!=='join') || sc.lost;
  }
  sc.onChange?.();
  return true;
}

export function sculptStatus(text, error = false) {
  const el = $('sculptStatus');
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('err', error);
}
