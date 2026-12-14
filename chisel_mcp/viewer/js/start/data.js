// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- start screen: what it shows (the server's /api/start, project_shelf.py) and the time ranges of the left column.
// screen.js fills in render/close, so the other start modules need no import of it.
import { api } from '../core.js';

export const st = {
  data: null,          // { current, projects: [...], linked: [...] }
  filter: 'recent',    // 'recent' | a time range | 'archive'
  folder: null,        // the linked Blender folder shown: { root, path }
  seq: 0,              // counts the drawings, so a slow folder listing does not land on a newer one
  render: () => {},
  close: () => {},
};

// time ranges by the last activity (opened or last step); the card shows the same word
export const RANGES = [
  ['today', 'Heute', 'Heute'], ['yesterday', 'Gestern', 'Gestern'], ['days', 'Letzte Tage', 'Letzte Tage'],
  ['week', 'Letzte Woche', 'Letzte Woche'], ['month', 'Letzter Monat', 'Letzter Monat'], ['older', 'Ältere Projekte', 'Älter'],
];
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function range(iso) {
  if (!iso) return 'older';
  const days = Math.round((dayStart(new Date()) - dayStart(new Date(iso))) / 864e5);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 7 ? 'days' : days < 14 ? 'week' : days < 31 ? 'month' : 'older';
}
export const rangeWord = (iso) => RANGES.find(([k]) => k === range(iso))[2];

export function shown() {
  const all = st.data?.projects || [];
  if (st.filter === 'archive') return all.filter((p) => p.archived);
  return all.filter((p) => !p.archived && (st.filter === 'recent' || range(p.last) === st.filter));
}

export async function load() {
  st.data = await api('/api/start');
  return st.data;
}

export const post = (what, body) => api(`/api/start/${what}`, { method: 'POST', body: JSON.stringify(body) });
