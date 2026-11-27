// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors

// ---------------------------------------------------------------- api
export const params = new URLSearchParams(location.search);
export let token = params.get('token') || '';
try {
  if (token) sessionStorage.setItem('chisel-token', token);
  else token = sessionStorage.getItem('chisel-token') || '';
} catch { /* storage blocked */ }
export const withToken = (url) => token ? url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token) : url;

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
