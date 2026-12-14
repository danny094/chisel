// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors

// ---------------------------------------------------------------- api
export const params = new URLSearchParams(location.search);
// Historical helper name. Viewer requests now use an HttpOnly session cookie.
try { sessionStorage.removeItem('chisel-token'); } catch { /* storage blocked */ }
export const withToken = (url) => url;

export async function api(path, options = {}) {
  const res = await fetch(withToken(path), {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

export const $ = (id) => document.getElementById(id);

/** a key belongs to this element: text fields, number fields, dropdowns, editable text. Sliders, ticks and buttons do
 * not hold keys: after moving a slider, the numpad, brush keys and shortcuts work on the 3D view again (focus.js). */
export const isTyping = (t) => !!t?.closest?.('textarea, select, [contenteditable="true"], [contenteditable=""]')
  || (t?.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range', 'color', 'submit', 'reset', 'file'].includes(t.type));

// Calls from the low-level scene module up into the feature modules. Each feature module registers its
// functions here when it loads, so scene.js imports none of them (that would turn the load order upside down).
export const hooks = {};
export const fmtTime = (s) => s.toFixed(1).replace('.', window.chiselLang === 'en' ? '.' : ',') + ' s';
export const fmtNum = (n) => n >= 1e6 ? (n / 1e6).toFixed(2).replace('.', window.chiselLang === 'en' ? '.' : ',') + ' M'
  : n >= 1e3 ? (n / 1e3).toFixed(1).replace('.', window.chiselLang === 'en' ? '.' : ',') + ' k' : String(n);

export const ui = {
  mode: 'watch', shade: 'matcap', viewing: null, state: null, placing: false,
  pendingPoint: null, analysis: null, showResolved: false,
};

export function showError(message) {
  const el = $('bannerErr');
  el.textContent = message;
  el.hidden = !message;
  if (message) setTimeout(() => { if (el.textContent === message) el.hidden = true; }, 6000);
}
