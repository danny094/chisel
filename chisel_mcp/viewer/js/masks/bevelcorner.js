// SPDX-License-Identifier: AGPL-3.0-or-later
// A single two-state control shared by the draft and the saved modifier.
export function innerMiterButton(value, onChange, className) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className + ' bevel-corner';
  const label = () => {
    const arc = value === 'ARC';
    button.textContent = window.chiselT(arc ? 'Innenecke · Rund' : 'Innenecke · Spitz') + ' ⇄';
    button.title = window.chiselT(arc ? 'Auf Spitz wechseln' : 'Auf Rund wechseln (Ausbreitung = Bevel-Breite)');
    button.dataset.miter = arc ? 'ARC' : 'SHARP';
  };
  button.onclick = () => {
    const next = value === 'ARC' ? 'SHARP' : 'ARC';
    if (onChange(next) === false) return;
    value = next;
    label();
  };
  label();
  return button;
}
