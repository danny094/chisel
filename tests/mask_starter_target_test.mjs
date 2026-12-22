// SPDX-License-Identifier: AGPL-3.0-or-later
// Keep the real menu transaction and number parser. Delay only its two API replies.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {starters} from '../chisel_mcp/viewer/js/masks/startershapes.js';
import {starterInput} from '../chisel_mcp/viewer/js/masks/starterinput.js';
import {changingGeometry} from '../chisel_mcp/viewer/js/masks/workmode.js';

const source = readFileSync(new URL('../chisel_mcp/viewer/js/masks/startermenu.js', import.meta.url),'utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'');
const noop = () => {};
async function create(scenario, shape='cube', mode='v') {
  const wheel = {id:'wheel'};
  const mk = {list:[wheel],sel:wheel.id,selMode:mode,mouse:{}};
  const ui = {mode:'full',state:{project:'First',reference_scope:'a'}};
  const fold = {list:[]}, panels = {}, calls = [];
  let capture, choose;
  const window = {
    chiselT:s=>s, addEventListener:(type,f)=>{capture=f},
    removeEventListener:(type,f)=>{assert.equal(f,capture);capture=null},
  };
  const api = (path,{body})=>new Promise((resolve,reject)=>{
    assert.equal(JSON.parse(body).scope,'a');
    calls.push({path,resolve,reject});
  });
  const maskById = id=>mk.list.find(m=>m.id===id);
  const stage = {window,ui,mk,fold,starters,starterInput,changingGeometry,api,maskById,
    $:id=>panels[id]??={}, isTyping:()=>false,maskGroup:{},hooks:{},
    starterSelection:()=>({edit:mk.sel,mode,project:ui.state.project}),
    selectMask:id=>mk.sel=id, setSelMode:value=>mk.selMode=value,
    selectAll:how=>{assert.equal(how,'all');mk.all=mk.sel},
    startScale:()=>{mk.modal={m:maskById(mk.sel),kind:'scale'}},
    modalKey:e=>{if(e.key==='Enter') mk.confirmed=mk.modal.m.id;else mk.modal.axis=e.key},
    startGrab:noop,startRotate:noop,modalMove:noop,framePoints:noop,maskStatus:noop,
    rememberStarter:noop,discardStarter:noop,loadFolders:noop,fromServer:m=>m,
    updateMaskBar:noop,setTool:noop,clearSel:noop};
  const install=runInNewContext(source+'\ninstallStarters',stage);
  install({dataset:{}},{addEventListener:(type,f)=>{choose=f}},noop);
  const run=choose({target:{closest:()=>({dataset:{shape}})}});
  function type(keys) {
    for(const key of keys) capture({key,preventDefault:noop,stopImmediatePropagation:noop});
    assert.equal(mk.sel,'wheel');assert.equal(mk.modal,undefined);
  }
  type(['s','x','1',',']);
  if(scenario==='switch') ui.state.reference_scope='b';
  calls[0].resolve({id:'folder'});
  await new Promise(resolve=>setImmediate(resolve));
  if(scenario==='switch') assert.equal(calls.length,1);
  else {
    assert.equal(calls[1].path,'/api/masks');
    type(['2','Enter']);
    if(scenario==='cancel') type(['Escape','Delete','e']);
    if(scenario==='failure') calls[1].reject(Error('failed'));
    else calls[1].resolve({id:'new',folder:'folder',created:1});
  }
  await run;
  assert.equal(capture,null);
  assert.ok(!mk.starterPending && !panels.vp.inert);
  if(scenario==='failure'||scenario==='switch') {
    assert.equal(mk.sel,'wheel');assert.equal(mk.list.length,1);
  } else {
    assert.equal(mk.all,'new');assert.equal(mk.selMode,mode);
  }
  if(scenario==='scale') {
    assert.equal(mk.confirmed,'new');assert.equal(mk.modal.exact,1.2);assert.equal(mk.modal.axis,'x');
  } else assert.equal(mk.modal,undefined);
}
for(const [shape,mode] of [['cube','v'],['plane','e'],['cylinder','f']]) await create('scale',shape,mode);
for(const scenario of ['failure','switch','cancel']) await create(scenario);
console.log('Starter target, early transform, cancellation, failure and project change OK');
