// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// A redraw while dragging replaces a whole view. Disposing its materials at once released their shader programs
// before the new materials were compiled, so WebGL linked every program again (100-190 per drag). Old materials stay
// alive until the new ones have been drawn once and share the cached programs.
let retired = [];
let timer = 0;
export function retire(material) {
  if (!material) return;
  retired.push(material);
  if (timer) return;
  timer = setTimeout(() => {
    const old = retired; retired = []; timer = 0;
    for (const x of old) x.dispose();
  }, 400);
}
