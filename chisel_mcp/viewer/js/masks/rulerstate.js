// SPDX-License-Identifier: AGPL-3.0-or-later
import { draftMove, mmPerUnit } from './rulermath.js';

// View aids are scoped to this viewer. They are not retopology guidelines.
export const aids={rulers:false,grid:false,guideSnap:false,gridSnap:false,pitch:5,unit:'mm'};
export const unitRatio=()=>1000/mmPerUnit[aids.unit];
export const draftView={axes:null,dragging:false};

export function projectSnap(md,delta) {
  if(!draftView.axes || md.kind!=='grab' || !md.m.space || !md.m.grouped ||
      md.m.mirror || md.reference || md.follow || md.base || md.pickingBase ||
      md.pickingDirection || md.pickingPlane || md.influence || md.xyz || md.entry ||
      md.exact!=null || md.idx.some(i=>md.fixed?.(i)))return null;
  return draftMove(md.orig,delta,draftView.axes,md.axis,aids);
}
