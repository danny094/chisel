// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { BRUSHES, dab, mirroredDab, candidates, neighbours } from '../chisel_mcp/viewer/js/sculpt/brushes.js';

const row = 201, r = 0.32513365;
const base = new Float32Array(3 * row * 3);
const normal = new Float32Array(base.length);
const tris = [];
for (let i=0; i<base.length/3; ++i) {
  base[i*3] = (i%row-100)/100;
  base[i*3+1] = (Math.floor(i/row)-1)/100;
  normal[i*3+2] = 1;
  if (i<2*row && i%row<row-1) tris.push(i,i+1,i+row,i+row,i+1,i+row+1);
}
const nb = neighbours(tris, base.length/3);
function stamp(tool, x, mirror, src=base, mask=null) {
  const p=src.slice(), c=[x,0,0], other=[-x,0,0];
  const sample=mirror ? mirroredDab : dab;
  sample(tool,p,normal,c,r,.5,true,nb,candidates(p,[c,other],r*1.05),mask);
  return p;
}
for (const {id} of BRUSHES) {
  if (id==='move') continue; // separate grab path
  const bump=base.slice();
  bump[3*(row+100)+2]=.03;
  if (id!=='draw') assert.deepEqual(stamp(id,0,true,bump),stamp(id,0,false,bump),id);
  const mask=new Uint8Array(row*3);
  mask[row+99]=1;
  const a=stamp(id,.08,true,bump,mask), b=stamp(id,-.08,true,bump,mask);
  assert.deepEqual(a,b,id+' left/right order');
  assert.deepEqual(a.slice(3*(row+99),3*(row+100)),bump.slice(3*(row+99),3*(row+100)));
  const far=stamp(id,.52,true,bump);
  assert.deepEqual(far,stamp(id,-.52,false,stamp(id,.52,false,bump)),id+' non-overlap');
}
for (const tool of ['draw','inflate']) {
  let prev=stamp(tool,0,true), maxStep=0;
  for (let j=1;j<=400;j++) {
    const x=j*r/360, p=stamp(tool,x,true);
    for (let i=0;i<row;i++) {
      const k=3*(row+i)+2;
      assert.equal(p[k],p[3*(2*row-i-1)+2]);
      assert.ok(Math.abs(p[k])<=r*(tool==='draw' ? .26 : .06)+1e-8);
      maxStep=Math.max(maxStep,Math.abs(p[k]-prev[k]));
    }
    prev=p;
  }
  assert.ok(maxStep < (tool==='draw' ? .00050 : .00012));
  console.log(tool,'400 steps across overlap, max delta (mm)',maxStep*1000);
}

// Blender 5.3.1, Draw, pressure off, Smooth sphere. On the axis two half
// contributions give slightly less than a single dab on the original plane.
const centre=3*(row+100)+2;
for(const strength of [.25,.5,1]){
  for (const sub of [false,true]) {
    const p=base.slice();
    dab('draw',p,normal,[0,0,0],r,strength,sub,nb);
    const d=(sub?-1:1)*r*strength*strength;
    assert.ok(Math.abs(p[centre]-d)<1e-7);
    const a=base.slice();
    mirroredDab('draw',a,normal,[0,0,0],r,strength,sub,nb);
    const t=Math.abs(d)/(2*r);
    assert.ok(Math.abs(a[centre]-d*.5*(1+(1-t)**2*(1+2*t)))<1e-7);
  }
}
// Matched 9 px samples at 60 px radius, 207.19165 px per metre.
const rr=60/207.19165;
for (const sign of [-1,1]) {
  const p=base.slice();
  for (let k=0;k<=20;k++) {
    mirroredDab('draw',p,normal,[sign*(-90+9*k)/207.19165,0,0],rr,.5,true,nb);
  }
  assert.ok(Math.abs(p[centre]+.22612584)<1e-6);
  assert.ok(Math.abs(Math.min(...p.filter((v,i)=>i%3===2))+.24586804)<1e-5);
}
