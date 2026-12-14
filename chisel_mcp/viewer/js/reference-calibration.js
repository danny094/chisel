// SPDX-License-Identifier: AGPL-3.0-or-later
// Coordinates are fractions of the displayed image, measured from top left.
// The image is never stretched. One Blender unit is one metre.
export const axes = {
  front:  { name:'Vorne',  sign:'−Y', normal:[0,-1,0], right:[1,0,0] },
  side:   { name:'Rechts', sign:'+X', normal:[1,0,0],  right:[0,1,0] },
  back:   { name:'Hinten', sign:'+Y', normal:[0,1,0],  right:[-1,0,0] },
  top:    { name:'Oben',   sign:'+Z', normal:[0,0,1],  right:[1,0,0] },
  bottom: { name:'Unten',  sign:'−Z', normal:[0,0,-1], right:[1,0,0] },
};
export const horizontal = view => view === 'top' || view === 'bottom';
export function complete(view, {a,b}) {
  return !!(a && b && (horizontal(view) ? b[0]-a[0] : a[1]-b[1]) >= .001);
}
export function placement(view, layout, image) {
  const slot = layout.slots[view];
  if (!slot || !complete(view,slot) || !image?.width || !image.height) return null;
  const {a,b} = slot, flat = horizontal(view);
  const origin = flat ? [(a[0]+b[0])/2, (a[1]+b[1])/2] : a;
  const span = flat ? (b[0]-a[0])*image.width : (a[1]-b[1])*image.height;
  const unit = (flat ? layout.width : layout.height ?? 1000) / 1000 / span;
  if (!(unit > 0 && Number.isFinite(unit))) return null;
  const width = image.width*unit, height = image.height*unit;
  return {width, height, x:(.5-origin[0])*width, y:(origin[1]-.5)*height};
}
