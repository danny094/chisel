// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { voxelBounds, nearestResolution } from '../chisel_mcp/viewer/js/sculpt/voxel-math.js';

// Blender remesh uses the longest *local* bounding-box side. Rotation,
// translation and an off-centre origin must not change the requested pitch.
const coords = new Float32Array([1, -1, -0.5, 2, 1, 0.5]);
const axes = [0, .5, 0, 0, -.5, 0, 0, 0, 0, 0, .5, 0, 8, 2, 0, 1];
assert.deepEqual(voxelBounds(coords, axes), { mm:1000, center:[1.5, 0, 0] });
assert.equal(nearestResolution(1000, 40, 16, 512), 25);
assert.equal(nearestResolution(1000, 20, 16, 512), 50);
assert.equal(nearestResolution(1000, 30, 16, 512), 33);
assert.equal(nearestResolution(2000, 30, 16, 512), 67);
for (const target of [NaN, 0, -1, Infinity]) {
  assert.equal(nearestResolution(1000, target, 16, 512), null);
}
for (const matrix of [axes.with(10, 1), axes.with(5, .2), axes.fill(0)]) {
  assert.equal(voxelBounds(coords, matrix), null);
}
console.log('Sculpt voxel scale and pitch OK');
