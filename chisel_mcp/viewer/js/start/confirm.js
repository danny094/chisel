// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- start screen: "„Name“ löschen?" before a project is deleted. Resolves true only on "Löschen".
import { $ } from '../core.js';

const dlg = $('startConfirm');
let answer = null;

export function confirmDelete(name) {
  $('startConfirmTitle').textContent = `„${name}“ löschen?`;
  dlg.showModal();
  $('startConfirmNo').focus();
  return new Promise((resolve) => { answer = resolve; });
}

function done(yes) {
  const resolve = answer;
  answer = null;
  if (dlg.open) dlg.close();
  resolve?.(yes);
}
$('startConfirmNo').addEventListener('click', () => done(false));
$('startConfirmYes').addEventListener('click', () => done(true));
dlg.addEventListener('close', () => done(false));
