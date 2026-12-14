// SPDX-License-Identifier: AGPL-3.0-or-later
// Run the viewer's E planner on the actual starter sheet, including the reverse direction.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {starters} from '../chisel_mcp/viewer/js/masks/startershapes.js';
import {readGroups,copyGroup,groupFaces,groupIds} from '../chisel_mcp/viewer/js/masks/facegroups.js';
import {edgeKey,endpoints} from '../chisel_mcp/viewer/js/masks/selectpath.js';
import {incidence,validLinks,plane} from '../chisel_mcp/viewer/js/masks/polygeometry.js';

const mk={};
const edgesOf=m=>new Map([...incidence(m.faces)].map(([key,u])=>[key,u.map(e=>e.fi)]));
const source=readFileSync('chisel_mcp/viewer/js/masks/extruderegion.js','utf8')
  .replace(/^import .*;\r?$/gm,'').replace(/^export /gm,'');
const extrude=runInNewContext(source+'\n;m=>extrudeRegion(m,extrudeInput(m))',{
  edgesOf,ekey:edgeKey,endpoints,selectionFor:()=>mk,copyGroup,groupFaces,mk,
});
const output={};
for (const mode of ['e','f']) {
  const {verts,faces,face_groups}=starters.get('plane').make();
  const m={v:verts.map(([x,y,z])=>({x,y,z,clone(){return {...this}}})),mir:verts.map((_,i)=>i),faces,space:true};
  readGroups(m,face_groups);
  mk.selMode=mode;
  mk.selected=new Set(mode==='f'?faces.keys():['0,1','1,2','2,3','3,4']);
  const {moved}=extrude(m);
  for (const i of moved) m.v[i].z-=.02;
  const walls=mode==='f'?16:4;
  assert.equal(m.faces.length,16+walls);
  assert.equal(m.v.length,mode==='f'?41:30);
  assert.deepEqual(groupIds(m),face_groups.concat(Array(walls).fill(7)));
  assert.ok(validLinks(m.faces,new Set(m.faces.flat())));
  assert.ok(m.faces.every(f=>plane(f.map(i=>m.v[i]))?.fan));
  const borders=[];
  for (const [id,uses] of incidence(m.faces)) {
    if (uses.length===1) borders.push(id);
    else {
      assert.equal(uses.length,2);
      assert.equal(uses[0].a,uses[1].b);
    }
  }
  assert.equal(borders.length,mode==='f'?16:18);
  output[mode]={verts:m.v.map(v=>[v.x,v.y,v.z]),faces:m.faces,face_groups:groupIds(m),space:true};
}
if (process.argv.includes('--data')) console.log(JSON.stringify(output));
else console.log('E on open sheet: 4-edge strip and whole region, consistent winding, borders and group IDs OK');
