// SPDX-License-Identifier: AGPL-3.0-or-later
// The full mesh is authoritative even when only a subset is drawn and picked.
import * as THREE from 'three';
import { clearProtection, protection } from './brushmask.js';

export function activeMask(sm) {
  const part = sm.savedMasks?.parts[sm.obj];
  return part?.masks.find(m => m.id === part.active);
}

function locks(sm) {
  // Retain the active layer for editing, tint and isolation only.
  const local = sm.namedLocks;
  const native = sm.native?.mask.bits;
  const shown = sm.isolation?.shown;
  sm.effectLocks = (local || sm.mask || shown) ? new Float32Array(sm.count) : null;
  if (!sm.effectLocks) return;
  for (let i = 0; i < sm.count; i++) {
    sm.effectLocks[i] = shown && !shown[i] ? 1 : Math.max(native?.[i] || 0, local ? local[i] / 100 : 0);
  }
}

function setIndex(sm, index) {
  sm.mesh.geometry.setIndex(index);
  sm.mask?.tint.geometry.setIndex(index);
  sm.native?.mask.tint.geometry.setIndex(index);
}

export function isolate(sm, enabled) {
  if (!!sm.isolation === enabled) return true;
  if (!enabled) {
    sm.isolation.restore();
  } else {
    const geo = sm.mesh.geometry;
    const {index, boundsTree} = geo;
    const {raycast} = sm.mesh;
    const keep = [], shown = new Uint8Array(sm.count), bits = sm.mask.bits;
    for (let i = 0; i < sm.tris.length; i += 3) {
      const a = sm.tris[i], b = sm.tris[i+1], c = sm.tris[i+2];
      if (bits[a] && bits[b] && bits[c]) {
        keep.push(a,b,c);
        shown[a] = shown[b] = shown[c] = 1;
      }
    }
    if (!keep.length) return false;
    // Detach the full BVH. Both stroke-start surfaces and normal picking
    // now use the filtered index. Restore and refit after sculpting.
    geo.boundsTree = null;
    sm.mesh.raycast = THREE.Mesh.prototype.raycast;
    setIndex(sm, new THREE.BufferAttribute(new Uint32Array(keep), 1));
    sm.isolation = {shown, restore() {
      sm.isolation.band?.dispose();
      setIndex(sm, index);
      geo.boundsTree = boundsTree;
      boundsTree?.refit();
      sm.mesh.raycast = raycast;
      sm.isolation = null;
    }};
  }
  sm.fixed = null;
  locks(sm);
  return true;
}

export function installMasks(sm, data, isolated = false) {
  isolate(sm, false);
  clearProtection(sm);
  sm.savedMasks = data;
  const rawLocks = data?.protection ? atob(data.protection) : null;
  if (rawLocks && rawLocks.length !== sm.count) throw new Error('Mask topology mismatch');
  sm.namedLocks = rawLocks && Uint8Array.from(rawLocks, x => x.charCodeAt(0));
  if (data?.weights) {
    const raw = atob(data.weights);
    if (raw.length !== sm.count) throw new Error('Mask topology mismatch');
    const bits = Float32Array.from(raw, x => x.charCodeAt(0)/100);
    protection(sm, bits).tint.visible = activeMask(sm).visible;
    // Legacy single-mask payload.
    if (!('protection' in data) && activeMask(sm).enabled)
      sm.namedLocks = Uint8Array.from(raw, x => x.charCodeAt(0));
  }
  locks(sm);
  if (isolated && sm.mask) return isolate(sm, true);
  return true;
}

export function encodeWeights(bits) {
  const bytes = Uint8Array.from(bits, v => Math.round(v*100));
  let raw = '';
  for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i+16384));
  return btoa(raw);
}
