// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { watchWebGL } from '../chisel_mcp/viewer/js/webgl-recovery.js';
import { ownModelResources } from '../chisel_mcp/viewer/js/model-resources.js';

const canvas = new EventTarget();
const states = [];
let gone = false, suspended = 0, resumed = 0, drawn = 0;
const failures = [];
const gate = watchWebGL(canvas, {
  contextLost: () => gone, notify: state => states.push(state),
  suspend: () => suspended++, resume: () => resumed++,
  report: error => failures.push(error), waitMs: 15,
});

const lost = () => {
  gone = true;
  const event = new Event('webglcontextlost', { cancelable: true });
  canvas.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  assert.equal(gate.ready(), false);
};
const restored = () => {
  gone = false;
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(gate.ready(), false, 'RESTORED is not yet a rendered frame');
};
const draw = () => { drawn++; };
assert.ok(gate.ready());
gone = true;
assert.equal(gate.ready(), false, 'Stop even before the queued loss event arrives');
lost();
assert.equal(suspended, 1);
gate.recover(draw);
await delay(25);
assert.equal(states.at(-1), 'waiting');
assert.equal(drawn, 0);
restored();
gate.recover(draw);
assert.ok(gate.ready());
assert.equal(resumed, 1);
lost();
restored();
gate.recover(() => { throw new Error('frame rejected'); });
assert.equal(states.at(-1), 'failed');
gate.recover(draw);
assert.equal(failures.length, 1);
assert.equal(resumed, 1);
lost();
restored();
gate.recover(() => { gone = true; });
assert.equal(states.at(-1), 'lost');
assert.equal(resumed, 1);
restored();
gate.recover(draw);
assert.ok(gate.ready());
assert.deepEqual([drawn, suspended, resumed], [2, 2, 2]);

const releaseLog = [];
const resource = (name, extra = {}) => ({ ...extra, dispose: () => releaseLog.push(name) });
const texture = resource('texture', { isTexture: true });
const material = resource('material', { map: texture, normalMap: texture });
const mesh = { geometry: resource('geometry'), material: [material, material], skeleton: resource('skeleton') };
const a = { traverse: fn => fn(mesh) }, b = { traverse: fn => fn(mesh) };
const release = ownModelResources({ scene: a, scenes: [a, b] });
mesh.material = resource('shared viewer style');
release();
release();
assert.deepEqual(releaseLog.sort(), ['geometry', 'material', 'skeleton', 'texture']);
console.log('WEBGL RECOVERY OK: suspend, late/repeated restore, failed frame, loss during redraw, GLB ownership');
