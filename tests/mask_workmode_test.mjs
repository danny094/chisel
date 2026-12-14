// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { editTarget, workspace, changingGeometry } from '../chisel_mcp/viewer/js/masks/workmode.js';
const base={id:'chair',space:true,grouped:true};
const mask={id:'cheek',space:false,grouped:true};
const loose={id:'floating',space:true,grouped:false};
const list=[base,mask,loose], old=JSON.stringify(list);
assert.equal(workspace(loose),'retopo');
assert.deepEqual(editTarget(list,'cheek'),{mode:'retopo',id:'cheek'});
assert.deepEqual(editTarget(list,'chair','retopo'),{mode:'retopo',id:null});
assert.deepEqual(editTarget(list,'cheek','edit'),{mode:'edit',id:'chair'});
assert.deepEqual(editTarget([],null,'retopo'),{mode:'retopo',id:null});
assert.equal(changingGeometry({creating:{pts:[]}}),false);
for(const state of [{knife:{}},{modPreview:{}},{modal:{}},{creating:{pts:[1]}},{drag:{}}])
  assert.ok(changingGeometry(state));
assert.equal(JSON.stringify(list),old);
console.log('Workspace routing and transaction guards OK');
