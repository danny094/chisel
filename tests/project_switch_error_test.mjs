// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

class Element {
  dataset = {};
  children = [];
  append(...nodes) { this.children.push(...nodes); }
  prepend(node) { this.children.unshift(node); }
  after(node) { this.children.push(node); }
  remove() { this.removed = true; }
  setAttribute() {}
  scrollIntoView() {}
  querySelector() { return this; }
}
const dialog = new Element(), main = new Element();
const context = { $: id => id === 'startMain' ? main : dialog, st:{data:{current:'Current'}},
  document:{createElement:() => new Element()}, window:{chiselLang:'en', chiselT:s => s} };
const source = readFileSync(new URL('../chisel_mcp/viewer/js/start/switcherror.js', import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'').replace(/^export /gm,'');
const api = runInNewContext(source + '\n;({showSwitchError, clearSwitchError, restoreSwitchError})',context);
for (const modal of [false,true]) {
  dialog.open = modal;
  api.showSwitchError('Reason');
  const host = modal ? dialog : main, notice = host.children[0];
  assert.equal(notice.children[0].textContent,'Project switch not possible');
  assert.equal(notice.children[1].textContent,'“Current” remains open. Reason');
  if (!modal) { main.children = []; api.restoreSwitchError(); assert.equal(main.children[0],notice); }
  api.clearSwitchError();
  assert.equal(notice.removed,true);
}
