// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- start screen: what its buttons and cards do. Opening anything leaves Sculpt mode first (asking to keep the
// sculpt) and closes the start screen afterwards; failures show in the red banner and the screen stays.
import { showError } from '../core.js';
import { chooseBlend, chooseFolder, openBlendFile } from '../blendopen.js';
import { switchMode } from '../controls.js';
import { switchProject } from '../projects.js';
import { chooseWay } from '../rail.js';
import { showTab } from '../bottomdock.js';
import { setWorkspace } from '../images.js';
import { gl } from '../guides/state.js';
import { awaitMaskSaves } from '../masks/save.js';
import { mk } from '../scene.js';
import { exitSculpt } from '../sculpt/ui.js';
import { sc } from '../sculpt/state.js';
import { confirmDelete } from './confirm.js';
import { load, post, st } from './data.js';

async function readyToSwitch() {
  if (mk.creating || mk.modal || mk.drag || mk.objModal || gl.draft || gl.drag) {
    showError('Laufende Maskenbearbeitung zuerst bestätigen oder abbrechen.');
    return false;
  }
  try { await awaitMaskSaves(); }
  catch (err) { showError(err.message); return false; }
  return !sc.on || exitSculpt();
}

async function reload() {
  try { await load(); } catch (err) { showError(err.message); }
  st.render();
}

export async function openProject(name) {
  if (name !== st.data?.current) {
    if (!(await readyToSwitch()) || !(await switchProject(name, false))) return;
  }
  setWorkspace('3d');
  st.close();
}

function freeName() {
  const taken = new Set((st.data?.projects || []).map((p) => p.name.toLowerCase()));
  const base = window.chiselLang === 'en' ? 'New project' : 'Neues Projekt';  // a folder name, so in the UI's language
  let name = base;
  for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${base} ${k}`;
  return name;
}

// way: 'edit', 'retopo', 'sculpt' (sculpt studio with its start card) or 'ai' (the agent works: image and 3D)
export async function newProject(way) {
  if (!(await readyToSwitch()) || !(await switchProject(freeName(), true))) return;
  st.close();
  try {
    await switchMode(way === 'ai' ? 'watch' : 'full');
    setWorkspace('3d');
    if (way === 'ai') showTab('ai');
    else await chooseWay(way);
  } catch (err) { showError(err.message); }
}

export async function openBlend() {
  if (!(await readyToSwitch())) return;
  if (await chooseBlend()) st.close();
}

export async function openBlendPath(path) {
  if (!(await readyToSwitch())) return;
  if (await openBlendFile(path)) st.close();
}

export async function linkFolder() {
  const path = await chooseFolder();
  if (!path) return;
  try {
    const res = await post('link', { path });
    await load();
    st.folder = { root: res.path, path: res.path };
    st.render();
  } catch (err) { showError(err.message); }
}

export async function unlinkFolder(path) {
  try { await post('unlink', { path }); } catch (err) { showError(err.message); }
  st.folder = null;
  await reload();
}

export async function archive(name, archived) {
  try { await post('archive', { name, archived }); } catch (err) { showError(err.message); }
  await reload();
}

export async function remove(name) {
  if (!(await confirmDelete(name))) return;
  try { await post('delete', { name }); } catch (err) { showError(err.message); }
  await reload();
}
