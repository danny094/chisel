// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import { Vector2 } from 'three';

let seq = 0;
export const newId = (p) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function pointerRay(ray, event, canvas, camera) {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new Vector2(((event.clientX-r.left)/r.width)*2-1, 1-((event.clientY-r.top)/r.height)*2), camera);
  return ray;
}
