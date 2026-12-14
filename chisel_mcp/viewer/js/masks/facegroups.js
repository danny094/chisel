// SPDX-License-Identifier: AGPL-3.0-or-later
// Bind IDs to face identity, so deleting a neighboring face cannot reassign a group.
const ids = new WeakMap();
const palette = ['#db9c64','#9a80b7','#6488a8','#488f8b','#6488a8','#488f8b','#a67b9f','#799a78','#bd8b61','#648cab'];

export const groupId = face => ids.get(face) ?? 0;
export const groupColor = (face, id = groupId(face)) => {
  return id ? palette[id <= palette.length ? id-1 : 6+(id-7)%4] : null;
};
export const groupIds = m => m.grouped ? m.faces.map(groupId) : undefined;

export function readGroups(m, groups) {
  m.grouped = Array.isArray(groups);
  if (m.grouped) m.faces.forEach((face,i) => ids.set(face,groups[i]));
}

export function copyGroup(face, result) {
  if (ids.has(face)) ids.set(result,ids.get(face));
  return result;
}

// A positive group ID belongs to one input mask. Reserve original IDs before remapping conflicts.
export function joinedGroups(target, sources) {
  if (![target, ...sources].some(mask => mask.grouped)) return undefined;
  const groups = target.faces.map(face => target.grouped ? groupId(face) : 0);
  const reserved = new Set([target, ...sources].flatMap(mask => groupIds(mask) || []));
  const used = new Set(groups);
  let next = 1;
  for (const source of sources) {
    const remap = new Map();
    for (const face of source.faces) {
      const id = source.grouped ? groupId(face) : 0;
      if (!id) { groups.push(0); continue; }
      if (!remap.has(id)) {
        let assigned = id;
        if (used.has(id)) {
          const slot = 7 + (id - 7) % 4;
          if (id >= 7) {
            assigned = slot;
            while (reserved.has(assigned) || used.has(assigned)) assigned += 4;
          } else {
            while (reserved.has(next) || used.has(next)) next++;
            assigned = next++;
          }
        }
        remap.set(id, assigned);
        used.add(assigned);
      }
      groups.push(remap.get(id));
    }
  }
  return groups;
}

export function groupFaces(m, first) {
  if (!m.grouped || first === m.faces.length) return;
  const next = m.faces.slice(0,first).reduce((n,f) => Math.max(n,groupId(f)+1),7);
  m.faces.slice(first).forEach(face => ids.set(face,next));
}

export function starterCube(subdivide = true) {
  const step = subdivide ? 1 : 4;
  const verts = [], faces = [], groups = [], index = new Map();
  const sides = [
    [[0,0,1],[1,0,0],[0,1,0]], [[0,0,-1],[1,0,0],[0,-1,0]],
    [[0,-1,0],[1,0,0],[0,0,1]], [[1,0,0],[0,1,0],[0,0,1]],
    [[0,1,0],[-1,0,0],[0,0,1]], [[-1,0,0],[0,-1,0],[0,0,1]],
  ];
  for (const [i,[n,u,v]] of sides.entries()) {
    function at(x,y) {
      const p = n.map((s,k) => s*2+x*u[k]+y*v[k]);
      const key = p.join(',');
      if (!index.has(key)) {
        index.set(key,verts.length);
        verts.push(p.map(c => c * 0.025));
      }
      return index.get(key);
    }
    for (let y=-2;y<2;y+=step) for (let x=-2;x<2;x+=step) {
      faces.push([at(x,y),at(x+step,y),at(x+step,y+step),at(x,y+step)]);
      groups.push(i+1);
    }
  }
  return {verts,faces,face_groups:groups,space:true};
}
