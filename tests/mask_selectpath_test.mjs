// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { edgeKey, pathsFrom, topology } from '../chisel_mcp/viewer/js/masks/selectpath.js';

// Six quads in a strip, an island, and a face touching the strip only at vertex 6.
const faces = Array.from({ length: 6 }, (_, i) => [i, i + 1, i + 8, i + 7]);
faces.push([14, 15, 16, 17], [6, 18, 19]);
const graph = mode => topology(20, faces, mode);
assert.deepEqual(pathsFrom(graph('v'), 0)(5), [0, 1, 2, 3, 4, 5]);
assert.equal(pathsFrom(graph('v'), 0)(14), null);
assert.equal(pathsFrom(graph('v'), 0)(-1), null);
const horizontal = Array.from({ length: 6 }, (_, i) => edgeKey(i, i + 1));
assert.deepEqual(pathsFrom(graph('e'), horizontal[0])(horizontal[5]), horizontal);
assert.deepEqual(pathsFrom(graph('e'), '5,6')('6,18'), ['5,6', '6,18']);
assert.equal(pathsFrom(graph('e'), horizontal[0])('14,15'), null);
assert.deepEqual(pathsFrom(graph('f'), 0)(5), [0, 1, 2, 3, 4, 5]);
assert.equal(pathsFrom(graph('f'), 0)(6), null);
assert.equal(pathsFrom(graph('f'), 0)(7), null);
assert.deepEqual(pathsFrom(graph('f'), 0)(0), [0]);

// Face order within a ring and winding do not affect the numeric tie break.
assert.deepEqual(pathsFrom(topology(11, [[0, 10, 5, 2]], 'v'), 0)(5), [0, 2, 5]);
assert.deepEqual(pathsFrom(topology(11, [[5, 10, 0, 2]], 'v'), 0)(5), [0, 2, 5]);
console.log('PATH TOPOLOGY OK');
