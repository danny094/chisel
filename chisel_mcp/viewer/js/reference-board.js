// SPDX-License-Identifier: AGPL-3.0-or-later
import { axes, complete, horizontal } from './reference-calibration.js';

export function paintBoard(board, draft, views, src, calibrating, changed) {
  board.replaceChildren();
  board.hidden = !views.length;
  if (board.hidden) return;
  const title = document.createElement('h2');
  title.textContent = calibrating ? 'Bilder ausrichten' : 'Referenzbilder zuordnen';
  const tip = document.createElement('p');
  tip.textContent = !calibrating ? 'Jedes Bild gehört zu einer orthografischen Ansicht.' :
    horizontal(views[0]) ? 'Links und rechts auf gleicher Höhe markieren. Die Mitte liegt am Ursprung.' :
    'Boden unter der Mitte markieren, dann die Oberkante. Erneut klicken zum Korrigieren.';
  const grid = document.createElement('div');
  grid.className = 'ref-grid';
  board.append(title,tip,grid);
  for (const key of views) {
    const s = draft.slots[key], axis = axes[key], flat = horizontal(key);
    const card = document.createElement('div');
    card.className = 'ref-figure';
    card.innerHTML = '<strong></strong><div class="ref-mat"><div class="ref-picture"><img draggable="false"></div></div><span></span>';
    const box = card.querySelector('.ref-picture'), img = box.firstChild, status = card.lastChild;
    card.firstChild.textContent = axis.name;
    img.alt = axis.name;
    img.src = src(key);
    box.dataset.view = key;
    function marks() {
      box.querySelectorAll('i').forEach(n => n.remove());
      if (!calibrating) { status.textContent = axis.sign; return; }
      for (const [index, point] of [s.a,s.b].entries()) {
        if (!point) continue;
        const mark = document.createElement('i');
        mark.className = (index ? 'second ' : '') + (flat ? 'across' : 'vertical');
        mark.style.left = point[0]*100+'%';
        mark.style.top = point[1]*100+'%';
        box.append(mark);
      }
      status.textContent = !s.a ? (flat ? '1 · Links' : '1 · Boden am Ursprung') :
        !s.b ? (flat ? '2 · Rechts' : '2 · Oberkante') :
        complete(key,s) ? '✓  2 / 2' : 'Punkte in der angegebenen Reihenfolge setzen.';
    }
    if (calibrating && !s.locked) {
      box.classList.add('placing');
      box.addEventListener('click', e => {
        const r = img.getBoundingClientRect();
        const p = [(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height];
        if (!p.every(n => n >= 0 && n <= 1)) return;
        if (!s.a || s.b) { s.a = p; s.b = null; } else s.b = p;
        marks();
        changed();
      });
    }
    marks();
    grid.append(card);
  }
}
