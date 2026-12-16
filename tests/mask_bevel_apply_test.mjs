// SPDX-License-Identifier: AGPL-3.0-or-later
// A healthy stack preview does not establish that one constituent row can be applied.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const panel = readFileSync(new URL('../chisel_mcp/viewer/js/masks/modpanel.js', import.meta.url), 'utf8')
  .replace(/^import .*;\r?$/gm, '');
const row = {type:'bevel', edges:[[0,1]], width:.01359, segments:12, show:true};
const good = {faces:[[0,1,2]], vmap:[0,1,2], v:[], collapsed_faces:[], cut_verts:[], face_groups:[1]};
const bad = {...good, collapsed_faces:[0]};

async function rejection(rows, preview, responses, expectedCalls, message) {
  const mask = {id:'test', modifiers:rows, faces:[[0,1,2]], face_groups:[1]};
  const shown = {...preview,native:preview};
  const original = JSON.stringify(mask);
  const calls = [], messages = [];
  const apply = runInNewContext(panel + '\napplyMod', {
    $: () => ({}), setInterval: () => {}, mk:{sel:mask.id}, maskById:() => mask,
    freeMesh:() => true, changingGeometry:() => false, previewReady:() => true,
    evaluated:() => shown, confirm:() => true, snapshot:() => ({}),
    ekey:(a,b) => [Math.min(a,b),Math.max(a,b)].join(','), readGroups:() => {},
    bevelCage:async (_mask,_mods,only) => {calls.push(only); return responses.shift();},
    maskStatus:(text,error) => {assert.ok(error); messages.push(text);},
    saveMask:() => assert.fail('rejection must not save'),
    pushHistory:() => assert.fail('rejection must not alter undo history'),
  });
  await apply(mask,0);
  assert.deepEqual(calls,expectedCalls);
  assert.equal(messages.length,1);
  assert.match(messages[0],message);
  assert.equal(JSON.stringify(mask),original);
}

await rejection([row],bad,[],[],/auf null/);
await rejection([row,{...row}],good,[bad],[0],/auf null/);
await rejection([row,{...row}],good,[good,{...good,faces:[[2,1,0]]}],[0,undefined],/Stapelergebnis/);
console.log('Bevel Apply rejects cached and independently evaluated collapses and preserves stack parity.');
