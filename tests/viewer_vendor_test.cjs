// SPDX-License-Identifier: AGPL-3.0-or-later
// node --experimental-vm-modules tests/viewer_vendor_test.cjs [path/to/extracted/viewer]
// Resolve the actual ESM graph without evaluating the third-party modules.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = process.argv[2] || path.join(__dirname, '../chisel_mcp/viewer');
const read = file => fs.readFileSync(path.join(root, file));
const page = read('index.html').toString();
const { imports } = JSON.parse(page.match(/<script type="importmap">([^<]+)<\/script>/)[1]);
const { packages } = JSON.parse(read('vendor/SOURCES.json'));
const expected = new Set();
for (const [name, version] of [['three', '0.160.0'], ['three-mesh-bvh', '0.7.3']]) {
  const pkg = packages[name];
  assert.equal(pkg.version, version);
  assert.ok(pkg.files.LICENSE);
  for (const [file, { sha256 }] of Object.entries(pkg.files)) {
    const local = 'vendor/' + name + '/' + file;
    assert.equal(createHash('sha256').update(read(local)).digest('hex'), sha256, local);
    if (local.endsWith('.js')) expected.add(local);
  }
}
const modules = new Map();
function resolve(spec, parent) {
  const target = spec.startsWith('.') ? path.posix.join(path.posix.dirname(parent.identifier), spec)
    : spec.startsWith('three/addons/') ? imports['three/addons/'] + spec.slice('three/addons/'.length)
    : imports[spec];
  const file = target?.replace(/^\.\//, '');
  assert.ok(expected.has(file), 'Unexpected dependency ' + spec + ' -> ' + target);
  if (!modules.has(file)) modules.set(file, new vm.SourceTextModule(read(file).toString(), { identifier: file }));
  return modules.get(file);
}
async function check() {
  const entry = new vm.SourceTextModule(`
    import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
    import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
    import { MeshBVH } from 'three-mesh-bvh';
  `);
  await entry.link(resolve);
  assert.deepEqual(new Set(modules.keys()), expected);
  console.log('Local viewer dependency graph and SHA-256 checks passed:', modules.size, 'modules');
}
check().catch(error => { console.error(error); process.exitCode = 1; });
