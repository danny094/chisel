// SPDX-License-Identifier: AGPL-3.0-or-later
// Same local float32 extent and integer resolution as sculpt_remesh._remesh.
export function voxelBounds(positions, matrix) {
  const lo = [Infinity,Infinity,Infinity], hi = [-Infinity,-Infinity,-Infinity];
  for (let i=0; i<positions.length; i+=3) {
    for (let j=0; j<3; j++) {
      lo[j] = Math.min(lo[j], positions[i+j]);
      hi[j] = Math.max(hi[j], positions[i+j]);
    }
  }
  const longest = Math.max(...hi.map((v,i) => Math.fround(v-lo[i])));
  const dot = (i,j) => matrix[i]*matrix[j] + matrix[i+1]*matrix[j+1] + matrix[i+2]*matrix[j+2];
  const sq = dot(0,0);
  if (!(longest>0 && sq>0)) return null;
  for (const i of [0,4,8]) for (const j of [0,4,8]) {
    if (Math.abs(dot(i,j)-(i===j?sq:0))>sq*1e-5) return null;
  }
  return {mm: longest*Math.sqrt(sq)*1000, center: hi.map((v,i) => (v+lo[i])/2)};
}

export function nearestResolution(mm, target, min, max) {
  if (!(target>0 && Number.isFinite(target))) return null;
  const a = Math.max(min, Math.min(max, Math.floor(mm/target)));
  const b = Math.min(max, a+1);
  return Math.abs(mm/a-target) <= Math.abs(mm/b-target) ? a : b;
}
