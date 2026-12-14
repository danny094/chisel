// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { installStamp } from './stampmenu.js';
import { $ } from '../core.js';
import { icon } from '../icons.js';
import { directions, wheelPreferences } from './editfavorites.js';

// Adapts the same live action buttons for the toolbar menu and radial shortcuts.
export function installEditMenu(actions, dismiss, showTools) {
  const stamp = installStamp(dismiss);
  const row = $('editActionRow'), cut = $('maskSplit');
  const buttons = new Map(), prefs = wheelPreferences(key => actions.has(key));
  const list = $('editToolList'), panel = $('editWheelSettings');
  const inputs = [], pictures = [];
  const simplify=document.createElement('label'), straight=document.createElement('input');
  simplify.className='edit-dissolve-option';
  straight.type='checkbox';
  simplify.append(straight, 'Gerade Zwischenpunkte am Rand auflösen');
  simplify.hidden=true;
  const note=document.createElement('p');
  note.dataset.noi18n='';
  note.hidden=true;
  row.after(note);
  for (const [key, item] of actions) {
    const button = key === 'split' ? cut : document.createElement('button');
    if (button !== cut) {
      button.type = 'button';
      button.className = 'edit-chip';
      button.dataset.action = key;
      button.hidden = true;
      if (item.icon) button.append(icon(item.icon));
      button.append(item.label);
      if (item.short) {
        const hint = document.createElement('small');
        hint.textContent = item.short;
        button.append(hint);
      }
      row.append(button);
      if (key==='dissolve') row.append(simplify);
      button.addEventListener('click', () => {
        if (!enabled(key)) return;
        if (item.submenu) { showTools(); list.hidden=true; stamp.show(); return; }
        const options=key==='dissolve' ? {straight:straight.checked} : undefined;
        dismiss();
        item.run(options);
      });
    } else button.addEventListener('click', dismiss);
    buttons.set(key, button);
  }
  function enabled(key) {
    const button = buttons.get(key);
    return !!button && !row.hidden && !button.hidden && !button.disabled;
  }
  function paintSlots(ok = true) {
    $('editWheelStorage').hidden = ok;
    prefs.read().forEach((key, i) => {
      inputs[i].value = key;
      const art = actions.get(key).icon;
      pictures[i].replaceChildren(...(art ? [icon(art)] : []));
    });
  }
  directions.forEach((name, i) => {
    const label = document.createElement('label');
    const caption = document.createElement('span');
    caption.append(String(i + 1) + ' ', document.createTextNode(name));
    const input = document.createElement('select'), picture = document.createElement('span');
    for (const [key,item] of actions) input.add(new Option(item.label, key));
    input.addEventListener('change', () => paintSlots(prefs.set(i, input.value)));
    label.append(caption, picture, input);
    inputs.push(input); pictures.push(picture);
    $('editWheelSlots').append(label);
  });
  paintSlots();
  $('editWheelReset').addEventListener('click', () => paintSlots(prefs.reset()));
  $('editWheelCustomize').addEventListener('click', () => {
    list.hidden = true; panel.hidden = false; inputs[0].focus();
  });
  return {
    resetPanel() { straight.checked=false; stamp.hide(); list.hidden = false; panel.hidden = true; },
    slots: () => prefs.read().map(key => ({ key, ...actions.get(key) })),
    enabled,
    run(key) { if (enabled(key)) buttons.get(key).click(); },
    render(visible, selection, hint) {
      note.hidden=!hint;
      const reason=hint ? window.chiselT(hint) : '';
      if (note.textContent!==reason) note.textContent=reason;
      for (const [key,b] of buttons) b.hidden = !visible.has(key);
      simplify.hidden=!visible.has('dissolve');
      if (simplify.hidden) straight.checked=false;
      row.hidden = !visible.size;
      stamp.redraw();
      const count = selection?.selected.size || 0;
      const nouns = {f:['Fläche','Flächen'], e:['Kante','Kanten'], v:['Punkt','Punkte']};
      const caption = $('editToolScope');
      const unit = nouns[selection?.mode]?.[count === 1 ? 0 : 1];
      const label = count && unit ? count + ' ' + window.chiselT(unit) : window.chiselT('Keine Auswahl');
      if (caption.textContent !== label) caption.textContent = label;
    },
  };
}
