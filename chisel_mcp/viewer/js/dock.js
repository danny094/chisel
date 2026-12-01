// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Side cards (Mesh, generators, references, notes) fold to the window edge: the card leaves the column and only
// a tab sticks out at the right edge, like a divider in a folder. A click on the tab brings the card back.
// Which cards are folded is remembered per browser. A column with every card folded gives its room to the view.
const KEY = 'chisel-docked';
const CHEV = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

const side = document.querySelector('.layout > .side');
const cards = [...side.querySelectorAll(':scope > section.card[data-dock]')];
let docked = new Set();
try { docked = new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { /* storage blocked */ }

const rail = document.createElement('nav');
rail.className = 'dockrail';
rail.setAttribute('aria-label', 'Eingeklappte Karten');
document.body.append(rail);

const titleOf = (card) => card.querySelector('.eyebrow')?.textContent.trim() || card.dataset.dock;

for (const card of cards) {
  const h = card.querySelector('.eyebrow');
  let head = h.parentElement;
  if (head === card) {  // a bare heading: give it a row so the fold button sits at its right end
    head = document.createElement('div');
    head.className = 'dock-head';
    h.replaceWith(head);
    head.append(h);
  }
  const fold = document.createElement('button');
  fold.type = 'button';
  fold.className = 'dock-fold';
  fold.innerHTML = CHEV;
  fold.setAttribute('aria-label', `${titleOf(card)} an den Rand klappen`);
  fold.title = 'An den Rand klappen';
  fold.addEventListener('click', () => setDocked(card, true));
  head.append(fold);
}

function setDocked(card, on) {
  if (on) docked.add(card.dataset.dock); else docked.delete(card.dataset.dock);
  try { localStorage.setItem(KEY, JSON.stringify([...docked])); } catch { /* storage blocked */ }
  render();
  if (!on) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function render() {
  rail.innerHTML = '';
  for (const card of cards) {
    const on = docked.has(card.dataset.dock);
    card.classList.toggle('docked', on);
    if (!on) continue;
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'docktab';
    tab.textContent = titleOf(card);
    tab.title = `${titleOf(card)} einblenden`;
    tab.addEventListener('click', () => setDocked(card, false));
    rail.append(tab);
  }
  rail.hidden = !rail.children.length;
  document.body.classList.toggle('has-dock', !rail.hidden);
  // nothing left in the column (the endpoint line does not count): let the 3D view and the scene panel use the room
  const open = [...side.querySelectorAll(':scope > section.card')].some((c) => !c.hidden && !c.classList.contains('docked'));
  document.body.classList.toggle('side-empty', !open);
}

for (const c of side.querySelectorAll(':scope > section.card')) new MutationObserver(render).observe(c, { attributes: true, attributeFilter: ['hidden'] });
render();
