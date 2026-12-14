// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
export const edgeKey = (a, b) => a < b ? `${a},${b}` : `${b},${a}`;
export const endpoints = key => key.split(',').map(Number);

// The order is numeric even for edge IDs: "2,3" precedes "10,11".
const compare = (a, b) => typeof a === 'number' ? a - b : compareEdges(a, b);
function compareEdges(a, b) {
  const [a0, a1] = endpoints(a);
  const [b0, b1] = endpoints(b);
  return a0 - b0 || a1 - b1;
}

export function topology(vertexCount, faces, mode) {
  const incidence = new Map();
  faces.forEach((face, i) => {
    face.forEach((a, j) => {
      const key = edgeKey(a, face[(j + 1) % face.length]);
      if (!incidence.has(key)) incidence.set(key, new Set());
      incidence.get(key).add(i);
    });
  });
  const count = mode === 'v' ? vertexCount : faces.length;
  const ids = mode === 'e' ? [...incidence.keys()] : Array.from({ length: count }, (_, i) => i);
  const neighbours = new Map(ids.map(id => [id, new Set()]));
  const connect = (a, b) => {
    if (a === b) return;
    neighbours.get(a).add(b);
    neighbours.get(b).add(a);
  };
  const connectIncident = list => {
    for (const a of list) for (const b of list) connect(a, b);
  };
  if (mode === 'e') {
    // Traverse the line graph lazily. A high-valence vertex need not allocate a clique.
    const byVertex = Array.from({ length: vertexCount }, () => []);
    for (const id of ids) for (const i of endpoints(id)) byVertex[i].push(id);
    return { ids, has: id => incidence.has(id), next: id => endpoints(id).flatMap(i => byVertex[i]).sort(compare) };
  }
  for (const [edge, adjacent] of incidence) {
    if (mode === 'v') connect(...endpoints(edge));
    else connectIncident(adjacent);
  }
  return { ids, has: id => neighbours.has(id), next: id => [...neighbours.get(id)].sort(compare) };
}

// Walk the strip across the clicked edge in both directions. At a pole
// the opposite edge of a quad is still unique. Never guess across a triangle,
// a boundary or an edge with more than two incident faces.
export function faceLoop(faces, edges, a, b) {
  const seed = edgeKey(a,b);
  const start = edges.get(seed) || [];
  const result = new Set();
  if (start.length > 2) return result;
  for (let fi of start) {
    let incoming = seed;
    while (!result.has(fi)) {
      const f = faces[fi];
      if (f.length !== 4 || new Set(f).size !== 4) break;
      const i = f.findIndex((v,k) => edgeKey(v,f[(k+1)%4]) === incoming);
      if (i < 0) break;
      result.add(fi);
      incoming = edgeKey(f[(i+2)%4],f[(i+3)%4]);
      const pair = edges.get(incoming);
      if (pair?.length !== 2) break;
      fi = pair[0] === fi ? pair[1] : pair[0];
    }
  }
  return result;
}

// Breadth first: fewest topology steps. Equal-length routes use ascending element IDs.
export function pathsFrom(graph, start) {
  const parent = new Map();
  if (graph.has(start)) {
    const queue = [start];
    parent.set(start, null);
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i];
      for (const next of graph.next(at)) {
        if (parent.has(next)) continue;
        parent.set(next, at);
        queue.push(next);
      }
    }
  }
  return target => {
    if (!parent.has(target)) return null;
    const path = [];
    for (let at = target; at !== null; at = parent.get(at)) path.push(at);
    return path.reverse();
  };
}
