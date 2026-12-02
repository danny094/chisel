// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// ---- distances ON the form instead of straight through the air. A straight line between two points of a mask cuts
// under a bend (the round edge of a roof); points spread evenly on it and then laid onto the form bunch up where the
// form bends. Here the line is sampled, every sample laid onto the form along the blended normal, and positions are
// taken by length along that path. Used by the bevel (its width and its rows).
const STEPS = 24;

/** The path a -> b on the form. proj(p, n) lays a point onto the form along n. */
export function formPath(a, b, na, nb, proj) {
  const pts = []; const nrm = []; const len = [0];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const n = na.clone().lerp(nb, t).normalize();
    pts.push(i === 0 ? a.clone() : i === STEPS ? b.clone() : proj(a.clone().lerp(b, t), n));
    nrm.push(n);
    if (i) len.push(len[i - 1] + pts[i].distanceTo(pts[i - 1]));
  }
  return { pts, nrm, len, total: len[STEPS] };
}

/** The point (and its normal) at length d along the path. */
export function atLength(path, d) {
  const { pts, nrm, len, total } = path;
  const x = Math.max(0, Math.min(total, d));
  let i = 1;
  while (i < STEPS && len[i] < x) i++;
  const span = len[i] - len[i - 1] || 1e-12;
  const t = (x - len[i - 1]) / span;
  return [pts[i - 1].clone().lerp(pts[i], t), nrm[i - 1].clone().lerp(nrm[i], t).normalize()];
}
