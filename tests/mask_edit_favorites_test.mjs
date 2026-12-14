// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import {strict as assert} from 'node:assert';
import {wheelPreferences} from '../chisel_mcp/viewer/js/masks/editfavorites.js';

const original = ['split','bevel','extrude','inset','merge','connect'];
const valid = key => original.includes(key);
let saved;
const prefs = () => wheelPreferences(valid, () => ({getItem:()=>saved,setItem:(_,s)=>{saved=s}}));
for (saved of ['{','[]', JSON.stringify([...original.slice(1),'removed']), JSON.stringify(original.map(()=>'split'))]) {
  assert.deepEqual(prefs().read(), original);
}
const session = prefs();
assert.ok(session.set(0,'extrude'));
assert.deepEqual(prefs().read(), ['extrude','bevel','split','inset','merge','connect']);
assert.equal(session.set(2,'missing'),false);
assert.equal(session.set(-1,'split'),false);
assert.deepEqual(prefs().read(),session.read());
assert.ok(session.reset());
assert.deepEqual(prefs().read(),original);
const denied = wheelPreferences(valid,()=>{throw Error('storage disabled')});
assert.equal(denied.set(0,'connect'),false);
assert.equal(denied.read()[0],'connect');
assert.deepEqual(prefs().read(),original);
console.log('EDIT FAVORITES OK: validation, swap, reload, reset, storage denied');
