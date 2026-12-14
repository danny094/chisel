// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// These are positions, clockwise from the top. Keep a layout independent of selection.
const storageKey = 'chisel.edit.wheel.v1';
export const directions = ['Oben','Rechts oben','Rechts unten','Unten','Links unten','Links oben'];
const defaults = ['split','bevel','extrude','inset','merge','connect'];

export function wheelPreferences(valid, storage = () => window.localStorage) {
  let slots = defaults.slice();
  try {
    const saved = JSON.parse(storage().getItem(storageKey));
    if (Array.isArray(saved) && saved.length === 6 && new Set(saved).size === 6 && saved.every(valid)) slots = saved;
  } catch { /* unavailable or malformed local settings */ }
  function persist() {
    try { storage().setItem(storageKey, JSON.stringify(slots)); return true; }
    catch { return false; } // still usable for this tab
  }
  return {
    read: () => slots.slice(),
    set(i, key) {
      if (!valid(key) || !Number.isInteger(i) || i < 0 || i >= slots.length) return false;
      const other = slots.indexOf(key);
      if (other >= 0) slots[other] = slots[i]; // moving a favorite exchanges both assignments
      slots[i] = key;
      return persist();
    },
    reset() { slots = defaults.slice(); return persist(); },
  };
}
