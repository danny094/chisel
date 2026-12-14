// SPDX-License-Identifier: AGPL-3.0-or-later
// Used by mask_parity_test.py --preflight. Requires Node 22.4+ (built-in WebSocket).
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const [profile, parityUrl] = process.argv.slice(2);
const viewer = new URL(parityUrl);
if (viewer.origin !== 'http://127.0.0.1:8766' || viewer.pathname !== '/viewer/') {
  throw Error('The preflight requires the isolated parity viewer on 127.0.0.1:8766.');
}
viewer.search = '';
const modules = ['three', 'three/addons/controls/OrbitControls.js', 'three/addons/loaders/GLTFLoader.js', 'three-mesh-bvh'];
const requests = new Map();
const passed = new Set();
let stage = 'starting the browser';
const deadline = setTimeout(() => {
  const missing = [...requests.values()].filter(url => !passed.has(url));
  console.error('PREFLIGHT TIMEOUT:', stage, missing.join('\n'));
  process.exit(1);
}, 45000);

async function browserTab() {
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (;;) {
    try {
      const port = Number((await fs.readFile(portFile, 'utf8')).split('\n')[0]);
      if (port > 0) {
        const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
        const tab = targets.find(t => t.type === 'page' && t.url === 'about:blank');
        if (tab) return tab;
      }
    } catch (err) {
      if (err.code !== 'ENOENT' && !err.cause?.code?.startsWith('ECONN')) throw err;
    }
    await sleep(100);
  }
}

async function main() {
  const target = await browserTab();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const pending = new Map();
  let serial = 0;
  function command(method, params = {}) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ method, params, id }));
    });
  }
  ws.onmessage = event => {
    const { id, result, error, method, params } = JSON.parse(event.data);
    if (id) {
      const entry = pending.get(id);
      pending.delete(id);
      if (error) entry.reject(Error(error.message)); else entry.resolve(result);
      return;
    }
    if (method === 'Network.requestWillBeSent' && params.request.url.startsWith(new URL('vendor/', viewer).href)) {
      requests.set(params.requestId, params.request.url);
    }
    const url = requests.get(params?.requestId);
    if (!url) return;
    if (method === 'Network.loadingFailed') console.error('IMPORT FAILED', url, params.errorText);
    if (method === 'Network.responseReceived') {
      console.log('IMPORT', params.response.status, url, params.response.fromDiskCache ? '(disk cache)' : '');
      if (params.response.status < 400) passed.add(url);
    }
  };
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  try {
    await command('Network.enable');
    await command('Page.enable');
    stage = 'opening ' + viewer.href;
    await command('Page.navigate', { url: viewer.href });
    while (!await evaluate("document.querySelector('script[type=importmap]') !== null")) await sleep(100);
    stage = 'importing ' + modules.join(', ');
    await evaluate(`Promise.all(${JSON.stringify(modules)}.map(async name => {
      try { await import(name); } catch (error) { throw Error(name + ': ' + error.message); }
    })).then(() => true)`);
    console.log('PREFLIGHT OK', modules.join(', '), '— running parity in the same tab.');
    const navigation = await command('Page.navigate', { url: parityUrl });
    if (navigation.errorText) throw Error(navigation.errorText);
  } finally {
    ws.close();
  }
}

main().catch(error => { console.error('PREFLIGHT FAILED:', stage, error.message); process.exitCode = 1; })
  .finally(() => clearTimeout(deadline));
