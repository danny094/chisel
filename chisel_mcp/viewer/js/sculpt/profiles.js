// SPDX-License-Identifier: AGPL-3.0-or-later
// Sculpt settings are viewer preferences. Frozen geometry, mirror and masks
// have different owners and never enter a persisted brush profile.
const key = 'chisel-sculpt-profiles-v1';
const range = (n, lo, hi, otherwise) => Number.isFinite(n) ? Math.max(lo, Math.min(hi,n)) : otherwise;
function parse(v, defaults) {
  return {
    radius:range(v?.radius,4,400,defaults.radius),
    strength:range(v?.strength,.01,1,defaults.strength),
    sub:v?.sub === true,
    sharp:v?.sharp === true,
    front:v?.front === true,
    stabilize:v?.stabilize === true,
    lag:range(v?.lag,2,40,12),
    damping:range(v?.damping,0,80,40),
  };
}
export function createProfiles(legacy) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* private storage */ }
  const defaults = parse(saved?.defaults, {radius:legacy.radius || 60, strength:legacy.strength ?? .5});
  const initial = new Map(), profiles = new Map();
  function get(tool) {
    if (!profiles.has(tool)) {
      const p = parse(saved?.[tool], defaults);
      initial.set(tool,{...p});
      profiles.set(tool,p);
    }
    return profiles.get(tool);
  }
  return {
    get,
    reset(tool) { Object.assign(get(tool), initial.get(tool)); },
    save() {
      try { localStorage.setItem(key,JSON.stringify({...saved,defaults,...Object.fromEntries(profiles)})); }
      catch { /* keep the session profile */ }
    },
  };
}

// Screen-space leash. Damping decays with cursor travel instead of frame time.
// No extra closing dab: lifting stops at the last filtered position.
export function follow(p, e, {lag,damping}) {
  const travel=Math.hypot(e.clientX-(p.lastX??p.x), e.clientY-(p.lastY??p.y));
  p.lastX=e.clientX; p.lastY=e.clientY;
  if (!travel) return;
  const x=e.clientX-p.x, y=e.clientY-p.y;
  const d=Math.hypot(x,y);
  if (d<=lag) return;
  const t=(d-lag)/d * (1-(damping/100)**(travel/lag));
  p.x+=t*x;
  p.y+=t*y;
}

// Lock back-facing vertices once at press. This is not an occlusion query.
// The transformed view vector is in the dual space of the local normals.
export function facingLocks(normals, view, locks) {
  const result=new Float32Array(normals.length/3);
  for(let i=0,j=0;i<result.length;i++,j+=3) {
    const dot=normals[j]*view.x+normals[j+1]*view.y+normals[j+2]*view.z;
    result[i]=dot>0 ? (locks?.[i] ?? 0) : 1;
  }
  return result;
}
