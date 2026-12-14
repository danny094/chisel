// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- start screen: one small menu at a time (the "Vorhandenes öffnen" list, a card's ⋯ menu).
// Closes on choosing, a click elsewhere or Esc (screen.js); the button that opened it shows aria-expanded.
let open = null;   // { menu, button, onClose }
export const menuOpen = () => !!open;

export function closeMenu() {
  if (!open) return;
  const { menu, button, onClose } = open;
  open = null;
  menu.hidden = true;
  button?.setAttribute('aria-expanded', 'false');
  onClose?.();
}

export function openMenu(menu, button, onClose) {
  const again = open?.menu === menu;
  closeMenu();
  if (again) return;
  open = { menu, button, onClose };
  menu.hidden = false;
  button?.setAttribute('aria-expanded', 'true');
  menu.querySelector('button')?.focus({ preventScroll: true });
}

document.addEventListener('pointerdown', (e) => {
  if (open && !open.menu.contains(e.target) && !open.button?.contains(e.target)) closeMenu();
}, true);
