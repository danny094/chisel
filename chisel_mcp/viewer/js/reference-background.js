// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { camera, scene, toThree } from './scene.js';
import { isOrtho, onAxis } from './viewortho.js';
import { axes, placement } from './reference-calibration.js';

const directions = Object.entries(axes).map(([key,a]) => [key, toThree(a.normal), toThree(a.right)]);
const imageBasis = new THREE.Matrix4();
const direction = new THREE.Vector3(), center = new THREE.Vector3(), up = new THREE.Vector3();
const loader = new THREE.TextureLoader();
const pictures = new Map();
let plane, current = null, images = [], saved, preview;
let scope;
export const pictureUrl = r => '/api/references/'+r.id+'.png?scope='+encodeURIComponent(scope);
export const activeView = () => current;
export const assigned = id => Object.values(saved?.slots || {}).some(s => s.id === id);
export function resetBackground() {
  if (plane) {
    scene.remove(plane);
    plane.material.dispose();
    plane.geometry.dispose();
  }
  for (const entry of pictures.values()) entry.map.dispose();
  pictures.clear();
  plane = current = saved = preview = null;
  images = [];
}
export function syncBackground(state) {
  if (scope !== state?.reference_scope) resetBackground();
  scope = state?.reference_scope;
  saved = state?.reference_layout;
  images = state?.references || [];
  const urls = new Set(images.filter(r=>assigned(r.id)).map(pictureUrl));
  for (const [url,entry] of pictures) if (!urls.has(url) || entry.failed) {
    entry.map.dispose();
    pictures.delete(url);
  }
}
export function previewSettings(layout) { preview = layout; }

function usePicture(url) {
  // Revisiting a view must not replace a decoded image with an empty texture.
  // A late load can only update its own entry, never the current plane.
  let entry = pictures.get(url);
  if (!entry) {
    entry = {ready:false};
    pictures.set(url,entry);
    entry.map = loader.load(url, () => { entry.ready = true; }, undefined, () => { entry.failed = true; });
    entry.map.colorSpace = THREE.SRGBColorSpace;
  }
  if (!entry.ready) return false;
  const map = entry.map;
  if (!plane) {
    plane = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
      map, transparent:true, depthWrite:false, toneMapped:false,
    }));
    plane.name = 'Chisel reference';
    plane.raycast = () => {};
    plane.renderOrder = -10000;
    scene.add(plane);
  } else plane.material.map = map;
  return true;
}

// Keep the plane just inside the far clip. Reproject the origin and compensate
// for Chisel's 1° axis camera so pan and zoom work without setting the target.
export function stepBackground() {
  if (plane) plane.visible = false;
  current = null;
  if (!isOrtho() || !(document.body.classList.contains('object-studio') ||
      document.body.classList.contains('edit-studio') ||
      document.body.classList.contains('sculpt-studio'))) return;
  direction.set(0,0,1).applyQuaternion(camera.quaternion);
  const match = directions.find(([,n]) => onAxis(n));
  if (!match) return;
  const [key,normal,right] = match;
  current = key;
  const layout = preview || saved, slot = layout?.slots?.[key];
  if (!slot?.visible || !slot.opacity) return;
  const image = images.find(r => r.id === slot.id);
  const size = placement(key,layout,image);
  if (!size) return;
  const distance = camera.position.dot(direction);
  if (distance <= 0) return;
  if (!usePicture(pictureUrl(image))) return;
  const depth = camera.far - (camera.far-camera.near)*.001;
  const parallel = !!camera.userData?.draftNormal;
  const scale = parallel ? 1 : depth/distance;
  up.crossVectors(normal,right);
  center.copy(right).multiplyScalar(size.x).addScaledVector(up,size.y);
  if (parallel) {
    plane.position.copy(center).addScaledVector(normal,(distance-depth-center.dot(direction))/normal.dot(direction));
    plane.quaternion.setFromRotationMatrix(imageBasis.makeBasis(right,up,normal));
  } else {
    center.addScaledVector(direction,-center.dot(direction));
    plane.position.copy(camera.position).lerp(center,scale);
    plane.quaternion.copy(camera.quaternion);
    up.set(0,1,0).applyQuaternion(camera.quaternion);
    center.set(1,0,0).applyQuaternion(camera.quaternion);
    plane.rotateZ(Math.atan2(right.dot(up),right.dot(center)));
  }
  plane.scale.set(size.width*scale,size.height*scale,1);
  plane.material.opacity = slot.opacity;
  plane.visible = true;
}
