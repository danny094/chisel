// SPDX-License-Identifier: AGPL-3.0-or-later
// Presentational DOM builders. Parts owns selection, scope and commands.
export function createPartRow(n, { marked, activeObject, freePlane, chosenStrand, strandMode, tr, openRowMenu }) {
  const row = document.createElement('div');
  row.className = 'scpart';
  row.setAttribute('role', 'button');
  row.tabIndex = 0;
  row.dataset.part = n;
  row.setAttribute('aria-selected', String(marked.has(n)));
  row.classList.toggle('active', n === activeObject && !freePlane && !chosenStrand);
  row.title = n === activeObject ? 'Wird gerade geformt' : 'Klick: dieses Teil formen · Strg+Klick: markieren';
  const dot = document.createElement('span');
  dot.className = 'scpdot';
  const name = document.createElement('span');
  name.className = 'scpname';
  name.textContent = n;
  name.dataset.noi18nText = '';
  row.append(dot, name);
  if (n === activeObject && !freePlane) {
    const act = document.createElement('span');
    act.className = 'scpactive';
    act.textContent = strandMode?tr('Ziel','Target'):'Aktiv';
    row.append(act);
  }
  {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'scpmore';
    more.textContent = '···';
    more.setAttribute('aria-label', `Menü für ${n}`);
    more.addEventListener('click', (e) => { e.stopPropagation(); openRowMenu(more, n); });
    row.append(more);
  }
  return row;
}

export function createMenuButton(menu, { label, title, disabled, run }) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.title = title || '';
  b.disabled = !!disabled;
  b.addEventListener('click', () => { menu.hidden = true; run(); });
  return b;
}
