// SPDX-License-Identifier: AGPL-3.0-or-later
import { $ } from '../core.js';
import { st } from './data.js';

let notice;
let host;

export function clearSwitchError() {
  notice?.remove();
  notice = host = null;
}

export function restoreSwitchError() {
  if (notice && host === $('startMain')) host.prepend(notice);
}

export function showSwitchError(reason) {
  clearSwitchError();
  const dialog = $('startNewDialog');
  host = dialog.open ? dialog : $('startMain');
  const english = window.chiselLang === 'en';
  const current = st.data?.current || $('projectName').textContent;
  notice = document.createElement('div');
  notice.className = 'start-switch-error';
  notice.setAttribute('role', 'alert');
  notice.dataset.noi18n = '';
  const title = document.createElement('strong');
  title.textContent = english ? 'Project switch not possible' : 'Projektwechsel nicht möglich';
  const detail = document.createElement('div');
  detail.textContent = (english ? '“' + current + '” remains open. ' : '„' + current + '“ bleibt geöffnet. ') + window.chiselT(reason);
  notice.append(title, detail);
  if (dialog.open) dialog.querySelector('h2').after(notice);
  else host.prepend(notice);
  notice.scrollIntoView({ block: 'nearest' });
}
