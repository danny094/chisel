// SPDX-License-Identifier: AGPL-3.0-or-later
import { groupId, groupIds } from './facegroups.js';
import { edgeKey } from './selectpath.js';
import { freeMesh } from './workmode.js';

// Group zero means unassigned. A group is never inferred from the display colour.
export function groupPlan(m, faces, target, sources = null) {
  if (!freeMesh(m)) return null;
  const ids = groupIds(m), used = new Set(ids);
  if (target === 'new') {
    target = 7;
    while (used.has(target)) target++;
  } else if (target !== 0 && !used.has(target)) return null;
  if (sources && (!target || sources.size < 2 || !sources.has(target) ||
      [...sources].some(id => !id || !used.has(id)))) return null;
  const selected = sources ? ids.flatMap((g,i) => sources.has(g) ? [i] : []) : [...faces];
  if (selected.some(i => !Number.isInteger(i) || !m.faces[i] || (m.isolation && !m.isolation.f.has(i)))) return null;
  if (!selected.some(i => ids[i] !== target)) return null;
  const locked=m.edit_guard?.groups;
  if (locked && selected.some(i=>ids[i]!==target && (locked.includes(target)||locked.includes(ids[i])))) return null;
  for (const i of selected) ids[i] = target;
  return ids;
}

// A view over the cage: IDs never shift, including faces after a hidden face.
export function isolateGroups(m, wanted) {
  const f = new Set(), e = new Set(), v = new Set(), groups = new Set();
  if (wanted) m.faces.forEach((face,i) => {
    const id = groupId(face);
    if (!id || !wanted.has(id)) return;
    f.add(i);
    groups.add(id);
    face.forEach((a,k) => { v.add(a); e.add(edgeKey(a,face[(k+1)%face.length])); });
  });
  if (f.size) m.isolation = { f,e,v,groups };
  else delete m.isolation;
}

// A shared vertex remains shared. Hidden-only points and hidden loops stay intact.
export function hiddenIntact(m, before) {
  const {f,v} = m.isolation;
  if (!before) return false;
  return before.faces.every((face,i) => f.has(i) ||
    (groupId(m.faces[i]) === before.face_groups[i] && face.length === m.faces[i]?.length &&
      face.every((id,k) => m.faces[i][k] === id && (v.has(id) || m.v[id]?.distanceToSquared(before.v[id]) === 0))));
}
