// SPDX-License-Identifier: AGPL-3.0-or-later
// Run with node tests/viewer_workspace.cjs and playwright-core with Chromium installed.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

async function main() {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const origin = 'http://viewer.test';
    const root = path.resolve(__dirname, '../chisel_mcp/viewer');
    await page.route(origin + '/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/api/')) {
        if (url.pathname === '/api/events') return route.fulfill({ status: 204 });
        const data = { versions: [], annotations: [], references: [], objects: [], projects: [], models: [], history: [], bound: false };
        return route.fulfill({ json: data });
      }
      const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
      return route.fulfill({ body: await fs.readFile(file), contentType: { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }[path.extname(file)] });
    });
    page.on('requestfailed', req => console.error(req.url(), req.failure()));
    await page.goto(origin);
    await page.waitForFunction(() => window.chiselDebug);
    await page.evaluate(async () => {
      const THREE = await import('three');
      const { scene, renderer, camera, controls, grid } = await import('/js/scene.js');
      const cube = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ color: 0xff0000 }));
      scene.add(cube);
      grid.visible = false;
      window.probe = () => {
        const gl = renderer.getContext();
        const rgb = new Uint8Array(4);
        gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgb);
        return { height: renderer.domElement.clientHeight, red: rgb[0] > 200 && rgb[1] < 30, view: [...camera.position.toArray(), ...controls.target.toArray()] };
      };
    });
    const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const probe = () => page.evaluate(() => window.probe());
    await frames();
    for (let i = 0; i < 3; i++) {
      const before = await probe();
      assert.ok(before.red && before.height > 100, JSON.stringify(before));
      await page.locator('[data-ws="image"]').click();
      await page.locator('#imageWs').waitFor({ state: 'visible' });
      await frames();
      await page.locator('[data-ws="3d"]').click();
      await frames();
      const after = await probe();
      assert.ok(after.red && after.height > 100, JSON.stringify(after));
      assert.deepEqual(after.view, before.view);
      await page.locator('#gizmo .axis:not(.neg)').nth(i).click();
      await page.waitForTimeout(500);
      assert.notDeepEqual((await probe()).view, after.view);
    }
    console.log('Three workspace round trips passed');
  } finally { await browser.close(); }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
