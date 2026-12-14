// SPDX-License-Identifier: AGPL-3.0-or-later
import {strict as assert} from 'node:assert';
import {axes, complete, horizontal, placement} from '../chisel_mcp/viewer/js/reference-calibration.js';

const near = (x,y) => assert.ok(Math.abs(x-y)<1e-9);
const cross = ([x,y,z],[a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a];
for (const [key,w,h,x,y,u,v] of [
  ['front',768,1024,384,994,384,37], ['side',768,1024,390,994,548,28],
  ['back',563,800,230,750,243,50], ['top',800,420,80,210,690,210], ['bottom',440,300,36,110,360,110],
]) {
  const flat=horizontal(key), a=[x/w,y/h], b=[u/w,v/h];
  const layout = {height:860,width:420,slots:{[key]:{a,b}}};
  const p = placement(key,layout,{width:w,height:h});
  const pos = ([i,j]) => [p.x+(i-.5)*p.width,p.y+(.5-j)*p.height];
  near(p.width/p.height,w/h);
  const [l,d] = pos(a), [r,t] = pos(b);
  if (flat) { near(l,-.21); near(r,.21); near(t,0); near(d,0); }
  else { near(l,0); near(d,0); near(t,.86); }
  assert.equal(complete(key,{a:b,b:a}),false);
  assert.equal(complete(key,{a,b:a}),false);
  const {normal,right} = axes[key];
  const up = cross(normal,right).map(n=>n||0);
  assert.deepEqual(up,flat ? [0,key==='top'?1:-1,0] : [0,0,1]);
  assert.deepEqual(cross(right,up).map(n=>n||0),normal);
  console.log(key, 'OK');
}
