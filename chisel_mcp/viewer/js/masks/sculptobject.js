// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Native Sculpt parts use the existing Object modal, but never a mask snapshot or pose.
import * as THREE from 'three';
import { api, hooks, ui, showError } from '../core.js';
import { camera, loadVersion, mk, renderer, root, scene } from '../scene.js';

const path = '/api/sculpt/object';
const say = (de,en) => window.chiselLang === 'en' ? en : de;
const nameOf = o => o.userData?.name || o.name;
let ticket = 0;
let outline = null;
mk.partRedo = [];

function failure(error) {
  if (error.message === 'stale-part') return say('Stand geändert. Teil erneut wählen.', 'Version changed. Select the part again.');
  if (error.message === 'bound-part') return say(
    'Nur eigenständige Sculpt-Teile ohne Bindung, Fäden, Stränge oder Retopo-Projektion bewegen.',
    'Choose a standalone Sculpt part without bindings, threads, strands or Retopo projection.');
  return say('Sculpt-Teil konnte nicht übernommen werden. Stand prüfen.', 'Could not apply the Sculpt transform. Check the current version.');
}

function alignOutline(node) {
  node.updateWorldMatrix(true,true);
  if (!outline || mk.nativePart?.node !== node) return;
  outline.matrix.copy(node.matrixWorld);
  outline.matrixWorldNeedsUpdate = true;
}

export function clearPart() {
  ticket++;
  if (outline) {
    scene.remove(outline);
    outline.material.dispose(); // geometry belongs to the GLB
    outline = null;
  }
  mk.nativePart = null;
}

function select(node, info, refresh) {
  clearPart();
  mk.nativePart = { node, info, refresh };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { size: {value: new THREE.Vector2()} },
    vertexShader: `uniform vec2 size;
      void main(){
        vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);
        vec2 n=(normalMatrix*normal).xy;
        p.xy+=n/max(.001,length(n))*4.0*p.w/size;
        gl_Position=p;
      }`,
    fragmentShader: 'void main(){gl_FragColor=vec4(1.,.52,.12,1.);}'
  });
  outline = new THREE.Mesh(node.geometry,mat);
  outline.matrixAutoUpdate = false;
  outline.onBeforeRender = () => renderer.getSize(mat.uniforms.size.value);
  alignOutline(node);
  scene.add(outline);
  refresh();
}

export async function selectClipboardPart(name,refresh) {
  const node=root?.children.find(o=>visible(o) && nameOf(o)===name);
  if (!node) throw Error('clip-data');
  const params=new URLSearchParams({object:name,scope:ui.state.reference_scope,version:root.userData.chiselStep});
  const info=await api(path+'?'+params);
  select(node,info,refresh);
}

function visible(node) {
  for (let p=node; p; p=p.parent) if (!p.visible) return false;
  return node.isMesh;
}

export async function pickPart(e,refresh) {
  if (!root || !root.visible || mk.partSaving) return;
  const rect = renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
  ray.setFromCamera({x:2*(e.clientX-rect.left)/rect.width-1,y:1-2*(e.clientY-rect.top)/rect.height},camera);
  const node = ray.intersectObject(root,true).find(hit => visible(hit.object))?.object;
  if (!node) return;
  const mine = ++ticket, model = root;
  const params = new URLSearchParams({object:nameOf(node),scope:ui.state.reference_scope,version:model.userData.chiselStep});
  try {
    const info = await api(path+'?'+params);
    if (ticket !== mine || root !== model || !visible(node) || mk.objModal || mk.objSel.size) return;
    // Standalone parts export as one mesh at the root. Never edit a nested primitive.
    if (node.parent !== model) throw Error('bound-part');
    select(node,info,refresh);
  } catch (err) {
    if (ticket === mine) showError(failure(err));
  }
}

// Match only the acknowledged step. Unrelated reloads invalidate the selection.
(hooks.modelLoaded ||= []).push(() => {
  const part = mk.nativePart;
  if (!part || mk.partSaving) return;
  const node = root.children.find(o => visible(o) && nameOf(o)===part.info.object);
  if (node && root.userData.chiselStep === part.info.version) select(node,part.info,part.refresh);
  else { clearPart(); part.refresh(); }
});

export function previewPart(md, factor=1, offset=null) {
  const node = md.part.node;
  node.position.copy(md.c);
  if (offset) node.position.add(offset);
  node.scale.copy(md.baseScale).multiplyScalar(factor);
  alignOutline(node);
}

async function write(expected, goal) {
  const model = root;
  if (!model || ui.viewing!==model.userData.chiselStep || expected.scope!==ui.state.reference_scope)
    throw Error('stale-part');
  mk.partSaving = true;
  try {
    const info = await api(path,{method:'POST',body:JSON.stringify({
      ...expected, version:model.userData.chiselStep, origin:goal.origin, scale:goal.scale
    })});
    if (info.scope !== ui.state.reference_scope) throw Error('stale-part');
    const part = mk.nativePart;
    if (part && part.info.uid === info.uid) {
      const node = root?.children.find(o => visible(o) && nameOf(o)===info.object);
      if (node) {
        node.position.set(info.origin[0],info.origin[2],-info.origin[1]);
        node.scale.setScalar(info.scale);
        select(node,info,part.refresh);
      } else clearPart();
    } else if (part) clearPart();
    if (ui.viewing !== info.version) loadVersion(info.version);
    return info;
  } finally { mk.partSaving=false; }
}

export async function commitPart(md,remember,finish) {
  const before = md.part.info;
  const d = md.displacement;
  const origin = d ? [before.origin[0]+d.x,before.origin[1]-d.z,before.origin[2]+d.y] : before.origin;
  const scale = before.scale * (md.kind==='scale' ? md.xyz?.[0] ?? md.factor ?? 1 : 1);
  try {
    if (!visible(md.part.node) || before.version!==root?.userData.chiselStep || md.part!==mk.nativePart) throw Error('stale-part');
    const after = await write(before,{origin,scale});
    if (before.revision !== after.revision) remember({kind:'part',before,after});
  } catch (err) {
    previewPart(md);
    clearPart();
    showError(failure(err));
  } finally { finish(); }
}

export async function partHistory(redo,refresh) {
  if (mk.partSaving || mk.objModal) return;
  const [from,to] = redo ? [mk.partRedo,mk.objUndo] : [mk.objUndo,mk.partRedo];
  const step = from.at(-1);
  if (step?.kind!=='part') return;
  try {
    await write(redo ? step.before : step.after,redo ? step.after : step.before);
    if (from.at(-1)===step) { from.pop(); to.push(step); }
  } catch (err) { showError(failure(err)); }
  refresh();
}
