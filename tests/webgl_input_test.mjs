import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../chisel_mcp/viewer/js/webgl-input.js', import.meta.url));
const { blockUnavailableInput } = await import('data:text/javascript;base64,' + source.toString('base64'));
const viewport = {};
function test(type, { safe = false, inViewport = false, key } = {}) {
  const result = { stopped: false, prevented: false };
  blockUnavailableInput({
    type, key,
    target: { closest: selector => selector === '#vp' ? (inViewport ? viewport : null) : safe },
    stopImmediatePropagation() { result.stopped = true; },
    preventDefault() { result.prevented = true; },
  }, viewport);
  return [result.stopped, result.prevented];
}

assert.deepEqual(test('click', { safe: true }), [false, false]);
assert.deepEqual(test('pointerup', { safe: true }), [true, false]);
assert.deepEqual(test('click'), [true, true]);
assert.deepEqual(test('submit', { safe: true }), [true, true]);
assert.deepEqual(test('keydown', { key: 'g', safe: true }), [true, true]);
assert.deepEqual(test('keydown', { key: 'Enter', safe: true }), [true, false]);
assert.deepEqual(test('keyup', { key: ' ', safe: true }), [true, false]);
assert.deepEqual(test('keydown', { key: 'Tab' }), [true, false]);
assert.deepEqual(test('wheel'), [true, false]);
assert.deepEqual(test('wheel', { inViewport: true }), [true, true]);
console.log('WebGL paused input policy passed');
