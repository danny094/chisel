// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Exercise the production screen-space picker with a single visible triangle.
class Point {
  constructor(x, y, z) { Object.assign(this, { x, y, z }); }
  clone() { return new Point(this.x, this.y, this.z); }
  project() { return this; } // This fixture's points are already in normalized device coordinates.
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  addScaledVector(p, s) { this.x += p.x * s; this.y += p.y * s; this.z += p.z * s; return this; }
  distanceTo(p) { return Math.hypot(p.x - this.x, p.y - this.y, p.z - this.z); }
}

const fold = { meshOn: false };
const view = {};
const v = [new Point(-.75,-.75,0), new Point(.75,-.75,0), new Point(0,.75,0)];
const mask = { id: 'test', grouped: true, v, faces: [[0,1,2]] };
const path = new URL('../chisel_mcp/viewer/js/masks/pick.js', import.meta.url);
const source = readFileSync(path, 'utf8').replace(/^import .*;\r?$/gm, '').replace(/^export /gm, '');
const pick = runInNewContext(source + '\n;rawFace', {
  fold, queueMicrotask, camera: { position: new Point(0,0,1) }, fovScale: () => 1,
  renderer: { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) } },
  mk: { views: new Map([[mask.id, { userData: Object.assign(view,{ vpos:v }) }]]) },
  faceTriangles: (_m, face) => [face], surfaceHit: () => ({ p: new Point(0,0,.8) }),
});
const click = { clientX: 50, clientY: 50 };
assert.equal(pick(click, mask), 0, 'A hidden reference cannot block a visible polygon face');
fold.meshOn = true;
assert.equal(pick(click, mask), -1, 'A visible nearer reference still blocks the same face');
fold.meshOn = false;
mask.faces = [[0,2,1]];
assert.equal(pick(click, mask), -1, 'A back face is not visible and remains unselectable');
view.openSheet = true;
assert.equal(pick(click, mask), 0, 'The visible back of an open sheet is selectable');
fold.meshOn = true;
assert.equal(pick(click, mask), -1, 'The open sheet still obeys real occlusion');
view.openSheet = fold.meshOn = false;
mask.grouped = false;
mask.faces = [[0,1,2]];
assert.equal(pick(click, mask), -1, 'Legacy masks keep the established depth filter');
