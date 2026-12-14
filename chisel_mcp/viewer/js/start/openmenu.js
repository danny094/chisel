// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- start screen: "Vorhandenes öffnen …": a Blender file as a new project, or a Blender folder to link.
import { $ } from '../core.js';
import { linkFolder, openBlend } from './actions.js';
import { closeMenu, openMenu } from './popmenu.js';

const btn = $('startOpenBtn');
const list = $('startOpenList');

btn.addEventListener('click', () => openMenu(list, btn));
$('startOpenBlend').addEventListener('click', () => { closeMenu(); openBlend(); });
$('startLinkFolder').addEventListener('click', () => { closeMenu(); linkFolder(); });
