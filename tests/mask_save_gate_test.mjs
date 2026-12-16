// SPDX-License-Identifier: AGPL-3.0-or-later
// Exercises browser save/export/finish handlers with a controlled REST acknowledgement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const handlers = new Map();
const events = [];
const mask = { id: 'fixture', created: '0', name: 'Fixture', faces: [], v: [], mir: [] };
const nodes = new Map();
const node = id => {
  if (!nodes.has(id)) nodes.set(id, {
    value: '', disabled: false,
    addEventListener: (kind, cb) => handlers.set(id + ':' + kind, cb),
  });
  return nodes.get(id);
};
const mk = { sel: mask.id, saving: Promise.resolve() };
const noop = () => {};
let reply;
let rejectGeometry = false;
let blenderWarning;
const sandbox = {
  $: node, mk, ui: { state: { locked: true } }, window: {}, sessionStorage: { setItem: noop },
  maskById: id => id === mask.id ? mask : null, toBlender: p => p,
  checkSymmetry: noop, rigidEnforce: noop, reconcileSmooth: noop, settleSmooth: noop,
  reconcileMods: noop, modsBody: () => ({ modifiers: [] }), trackRules: noop,
  updateMaskBar: noop, loadMasks: noop, fmtNum: String,
  renderFolders: noop, snapshot: () => ({}), refresh: noop, setMode: mode => events.push(mode),
  maskStatus: (message, error) => { if (error) events.push('error'); },
  showError: () => events.push('error'),
  api: async (url, { body }) => {
    if (url.endsWith('/'+mask.id)) {
      const data = JSON.parse(body);
      if ('verts' in data && reply) await reply;
      if ('verts' in data && rejectGeometry) throw new Error('Fixture refused geometry');
      return { id: mask.id, blender_warning: blenderWarning, changed: String(Number(mask.changed || 0) + 1) };
    }
    events.push(url);
    return { object: 'Fixture mesh', faces: 1, quads: 1, edge_mm_mean: 1, off_surface_mm_max: 0 };
  },
};
function run(name, exports = {}) {
  const url = new URL('../chisel_mcp/viewer/js/' + name, import.meta.url);
  const source = readFileSync(url, 'utf8')
    .replace(/^import\s+[\s\S]*?\sfrom\s+['"][^'"]+['"];\r?$/gm, '')
    .replace(/^export\s+/gm, '');
  const names = Object.keys(exports);
  return runInNewContext(source + '\n;({' + names.join(',') + '})', sandbox, {filename: name});
}
Object.assign(sandbox, run('masks/facegroups.js', { groupIds: true }));
Object.assign(sandbox, run('masks/save.js', { saveMask: true, saveModifiers: true, awaitMaskSaves: true }));
run('masks/mesh.js');
run('controls.js');
const click = id => handlers.get(id + ':click')();

let ack;
reply = new Promise(resolve => { ack = resolve; });
sandbox.saveMask(mask);
const request = click('meshRun');
const finish = click('fullDone');
await Promise.resolve();
assert.deepEqual(events, [], 'Neither export nor unlock starts while geometry POST is pending');
rejectGeometry = true;
ack();
await Promise.all([request, finish]);
assert.equal(events.filter(e => e === 'error').length, 3);
assert.ok(!events.some(e => e.startsWith('/api/')), 'Rejected geometry blocks export and unlock');

sandbox.saveModifiers(mask);
await mk.saving;
await assert.rejects(sandbox.awaitMaskSaves(), /Fixture refused geometry/);
rejectGeometry = false;
reply = null;
sandbox.saveMask(mask);
await click('meshRun');
await click('fullDone');
assert.deepEqual(events.slice(-3), ['/api/masks/fixture/densify', '/api/lock', 'watch']);
blenderWarning = 'Blender sync failed.';
const previous = mask.changed;
sandbox.saveMask(mask);
await mk.saving;
assert.notEqual(mask.changed, previous);
await assert.rejects(sandbox.awaitMaskSaves(), /Blender sync failed/);
blenderWarning = null;
sandbox.saveMask(mask);
await sandbox.awaitMaskSaves();
console.log('MASK SAVE GATES OK: pending, rejected, modifier-only and recovered geometry');
