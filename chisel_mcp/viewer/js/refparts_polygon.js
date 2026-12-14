// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors

export function polygonBox(points) {
  const [x, y] = points[0];
  return points.reduce(([l, t, r, b], [px, py]) => [
    Math.min(l, px), Math.min(t, py), Math.max(r, px), Math.max(b, py),
  ], [x, y, x, y]);
}

export const inBox = ([x, y], [l, t, r, b]) => x >= l && x <= r && y >= t && y <= b;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function intersects(a, b, c, d) {
  const abC = cross(a, b, c), abD = cross(a, b, d);
  const cdA = cross(c, d, a), cdB = cross(c, d, b);
  return (abC * abD < 0 && cdA * cdB < 0)
    || (!abC && inBox(c, polygonBox([a, b]))) || (!abD && inBox(d, polygonBox([a, b])))
    || (!cdA && inBox(a, polygonBox([c, d]))) || (!cdB && inBox(b, polygonBox([c, d])));
}

export function validPolygon(points) {
  if (points.length < 3 || new Set(points.map(p => p.join(','))).size !== points.length) return false;
  const n = points.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n], c = points[(i + 2) % n];
    area += a[0] * b[1] - b[0] * a[1];
    if (!cross(a, b, c) && (inBox(c, polygonBox([a, b])) || inBox(a, polygonBox([b, c])))) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (intersects(a, b, points[j], points[(j + 1) % n])) return false;
    }
  }
  return Math.abs(area) >= 2;
}

export function polygonCursor(svg, event) {
  const matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  const { width, height } = svg.viewBox.baseVal;
  return inBox([p.x, p.y], [0, 0, width, height]) ? [p.x, p.y] : null;
}

export function nearStart(svg, event, points) {
  if (!points.length) return false;
  const start = new DOMPoint(...points[0]).matrixTransform(svg.getScreenCTM());
  return Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 8;
}

export function appendCorner(points, point) {
  const corner = point.map(Math.round);
  if (points.some(p => same(p, corner))) return false;
  points.push(corner);
  return true;
}
