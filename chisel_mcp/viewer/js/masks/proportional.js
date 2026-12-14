// SPDX-License-Identifier: AGPL-3.0-or-later
// Distances are measured on the original cage, never across a gap or on the preview.
const radii = new WeakMap();

function distances(v, faces, seeds) {
  const links = v.map(() => new Map());
  for (const face of faces) face.forEach((a,k) => {
    const b = face[(k+1)%face.length];
    const length = v[a].distanceTo(v[b]);
    links[a].set(b,length);
    links[b].set(a,length);
  });
  const dist = new Float64Array(v.length).fill(Infinity);
  const heap = [];
  function push(i,d) {
    dist[i] = d;
    let k = heap.length;
    while (k && heap[(k-1)>>1][0] > d) {
      heap[k] = heap[(k-1)>>1];
      k = (k-1)>>1;
    }
    heap[k] = [d,i];
  }
  for (const i of seeds) push(i,0);
  while (heap.length) {
    const [d,i] = heap[0], last = heap.pop();
    if (heap.length) {
      let k = 0;
      while (2*k+1 < heap.length) {
        let child = 2*k+1;
        if (heap[child+1]?.[0] < heap[child][0]) child++;
        if (last[0] <= heap[child][0]) break;
        heap[k] = heap[child];
        k = child;
      }
      heap[k] = last;
    }
    if (dist[i] !== d) continue;
    for (const [j,length] of links[i]) if (d+length < dist[j]) push(j,d+length);
  }
  return dist;
}

export function startInfluence(md) {
  const {m,before,idx} = md;
  const seeds = new Set(idx);
  if (m.mirror) for (const i of idx) seeds.add(m.mir[i]);
  const dist = distances(before.v,before.faces,seeds);
  // A mirror pair still has one driver. The nearer side supplies its weight.
  const neighbours = [];
  let min = Infinity, max = 0;
  dist.forEach((d,i) => {
    if (!Number.isFinite(d) || seeds.has(i)) return;
    const j = m.mirror ? m.mir[i] : i;
    if (j !== i && (dist[j] < d || (dist[j] === d && j < i))) return;
    neighbours.push([i,d]);
    if (d > 0) min = Math.min(min,d);
    max = Math.max(max,d);
  });
  if (!Number.isFinite(min)) min = 0.01;
  md.influence = {neighbours, min:min/16, max:Math.max(max,min)*4, radius:radii.get(m) ?? min*2};
  resizeInfluence(md,1);
}

export function resizeInfluence(md, factor) {
  const inf = md.influence;
  inf.radius = Math.min(inf.max,Math.max(inf.min,inf.radius*factor));
  radii.set(md.m,inf.radius);
  md.weights = new Map();
  for (const [i,d] of inf.neighbours) {
    if (d >= inf.radius) continue;
    const t = 1-d/inf.radius;
    md.weights.set(i,t*t*(3-2*t));
  }
  md.fields = null; // recompute eligible snap targets after changing the radius
}

export function movingIndices(md) {
  return md.weights ? [...md.idx, ...md.weights.keys()] : md.idx;
}
