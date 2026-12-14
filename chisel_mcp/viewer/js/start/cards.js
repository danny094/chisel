// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- start screen: the cards. A project or .blend file (preview, name, one line below) and a folder (icon, name,
// optional line, ›). Names come from disk and are never translated.
import { withToken } from '../core.js';
import { closeMenu, openMenu } from './popmenu.js';

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function preview(src) {
  const box = el('div', 'start-preview');
  if (src) {
    const img = el('img');
    img.src = withToken(src);
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => box.replaceChildren(el('span', 'start-nopreview', 'Keine Vorschau')));
    box.append(img);
  } else {
    box.append(el('span', 'start-nopreview', 'Keine Vorschau'));
  }
  return box;
}

// opts: { name, sub, thumb, current, onOpen, menu: [[label, fn, danger?], …] }
export function fileCard({ name, sub, thumb, current = false, onOpen, menu = null }) {
  const card = el('div', 'start-card' + (current ? ' current' : ''));
  const open = el('button', 'start-cardopen');
  open.type = 'button';
  open.setAttribute('data-noi18n-aria-label', '');
  open.setAttribute('aria-label', name);
  open.addEventListener('click', onOpen);
  const title = el('b', null, name);
  title.dataset.noi18n = '';
  open.append(preview(thumb), title, el('small', null, sub));
  card.append(open);
  if (menu) {
    const more = el('button', 'start-more', '⋯');
    more.type = 'button';
    more.setAttribute('aria-label', `Menü für ${name}`);
    more.setAttribute('aria-haspopup', 'menu');
    const list = el('div', 'start-menu start-cardmenu');
    list.setAttribute('role', 'menu');
    list.hidden = true;
    menu.forEach(([label, fn, danger], i) => {
      if (i) list.append(el('hr'));
      const item = el('button', danger ? 'danger' : null, label);
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.addEventListener('click', () => { closeMenu(); fn(); });
      list.append(item);
    });
    more.addEventListener('click', () => {
      card.classList.add('menu-open');
      openMenu(list, more, () => card.classList.remove('menu-open'));
      // no room to the right (last card of a row): open it to the left of ⋯
      list.classList.remove('flip');
      const edge = card.closest('.start-main')?.getBoundingClientRect().right ?? innerWidth;
      list.classList.toggle('flip', list.getBoundingClientRect().right > edge - 8);
    });
    card.append(more, list);
  }
  return card;
}

export function folderCard({ name, sub = '', onOpen, missing = false }) {
  const b = el('button', 'start-folder' + (missing ? ' missing' : ''));
  b.type = 'button';
  const icon = el('img');
  icon.src = 'img/start/folder.svg';
  icon.width = 36;
  icon.height = 32;
  icon.alt = '';
  const text = el('span', 'start-foldertext');
  const title = el('b', null, name);
  title.dataset.noi18n = '';
  text.append(title);
  if (sub) text.append(el('small', null, sub));
  b.append(icon, text, el('i', null, '›'));
  b.addEventListener('click', onOpen);
  return b;
}
