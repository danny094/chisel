// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { $, api, fmtTime, hooks, showError, ui, withToken } from './core.js';

// --------------------------------------------------------------- three
export const vp = $('vp');
export const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
vp.prepend(renderer.domElement);
renderer.domElement.setAttribute('aria-label', '3D-Modell, mit der Maus drehen');

export const scene = new THREE.Scene();
scene.background = new THREE.Color(0x141518);
export const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
camera.position.set(3, 2, 3);
export const controls = new OrbitControls(camera, renderer.domElement);
/** sizes and tolerances that grow with the camera distance are meant for the normal 40° view: this factor keeps them
 *  right in an orthographic axis view (viewortho.js, 1°, the camera much farther away) */
export const fovScale = () => Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.tan(THREE.MathUtils.degToRad(40) / 2);
controls.enableDamping = true;
controls.autoRotateSpeed = 1.5;

scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2b30, 1.1));
export const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(3, 5, 4);
scene.add(key);
export const rim = new THREE.DirectionalLight(0xb9d8ff, 0.8);
rim.position.set(-4, 2, -3);
scene.add(rim);
export const grid = new THREE.GridHelper(10, 20, 0x3a3c41, 0x26282c);
grid.material.transparent = true;
grid.material.opacity = 0.6;
scene.add(grid);

export function makeMatcap() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(95, 85, 10, 128, 128, 140);
  grad.addColorStop(0, '#f6efe4');
  grad.addColorStop(0.45, '#c9bba8');
  grad.addColorStop(0.85, '#5d554c');
  grad.addColorStop(1, '#2c2824');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
export const materials = {
  matcap: new THREE.MeshMatcapMaterial({ matcap: makeMatcap() }),
  wire: new THREE.MeshBasicMaterial({ color: 0x7de3c2, wireframe: true }),
  lit: new THREE.MeshStandardMaterial({ color: 0xbdb5a8, roughness: 0.7, metalness: 0 }),
};

export let root = null;
export let mixer = null;
export let clips = [];
export let action = null;
export let playing = false;
export let speed = 1;
export let framedOnce = false;
// Full Mode folders with origin points (see "folders & origin" below); declared here, the render loop uses them
export const fold = { list: [], sel: null, hidden: false, point: null, rightDown: null, anim: null, opacity: 1, meshOn: true,
  newParent: null, collapsed: new Set(), off: new Set() };
// Full Mode masks (see "masks" below): nets on the surface; declared here because the render loop uses them
export const mk = { list: [], sel: null, creating: null, surface: null, views: new Map(), dirty: new Set(),
  drag: null, pick: null, hover: null, history: new Map(), saving: Promise.resolve(), off: new Set(), posed: false,
  objSel: new Set(), active: null };  // Object Mode: the chosen masks and the active one (Tab edits it)
export const maskGroup = new THREE.Group();
maskGroup.visible = false;
scene.add(maskGroup);
export const markerGroup = new THREE.Group();
markerGroup.visible = false;
scene.add(markerGroup);
export const markerGeo = new THREE.SphereGeometry(1, 16, 12);
export const loader = new GLTFLoader();
export const clock = new THREE.Clock();

export function applyShading() {
  if (!root) return;
  root.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.userData.original) o.userData.original = o.material;
    o.material = ui.shade === 'original' ? o.userData.original : materials[ui.shade];
  });
  if (hooks.applyMeshOpacity && (fold.opacity < 0.999 || !fold.meshOn)) hooks.applyMeshOpacity();
}

export function frame(force = false) {
  if (!root || (framedOnce && !force)) return;
  // before the first render a skinned mesh's bone matrices are still empty, so its box sits at the origin in
  // the wrong size and the camera would orbit around empty space; pose the bones first, then measure
  root.updateMatrixWorld(true);
  root.traverse((o) => { if (o.isSkinnedMesh) { o.skeleton.update(); o.computeBoundingBox(); o.computeBoundingSphere(); } });
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 0.01);
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.1;
  const dir = new THREE.Vector3(1, 0.65, 1.2).normalize();
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.near = Math.max(dist / 1000, 0.001);
  camera.far = dist * 100;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
  grid.position.y = box.min.y;
  grid.scale.setScalar(Math.max(radius, 0.5));
  framedOnce = true;
}

export function setupAnimations(gltf) {
  mixer = null;
  action = null;
  clips = gltf.animations || [];
  const select = $('clip');
  select.innerHTML = '';
  if (!clips.length) {
    select.append(new Option('Keine Animation'));
    select.disabled = $('play').disabled = $('scrub').disabled = true;
    $('tNow').textContent = $('tEnd').textContent = fmtTime(0);
    setPlaying(false);
    return;
  }
  mixer = new THREE.AnimationMixer(root);
  clips.forEach((clip, i) => select.append(new Option(clip.name || `Clip ${i + 1}`, String(i))));
  select.disabled = $('play').disabled = $('scrub').disabled = false;
  selectClip(0);
}

export function selectClip(index) {
  if (!mixer) return;
  mixer.stopAllAction();
  action = mixer.clipAction(clips[index]);
  action.play();
  action.paused = !playing;
  $('tEnd').textContent = fmtTime(clips[index].duration);
}

// the animation state belongs here; other modules change it only through these functions
export function stopAnimation() {
  if (mixer) { mixer.stopAllAction(); action = null; }
}
export function setSpeed(value) { speed = value; }
export function dropModel() {  // project switch: forget the shown model
  framedOnce = false;
  if (root) { scene.remove(root); root = null; }
}

export function setPlaying(on) {
  playing = on && !!action;
  if (action) action.paused = !playing;
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Abspielen');
  $('playIcon').setAttribute('d', playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M7 4l13 8-13 8z');
}

export let loadToken = 0;
export function loadVersion(id) {
  if (!id) return;
  const mine = ++loadToken;
  ui.viewing = id;
  hooks.renderVersions?.();
  hooks.renderInfo?.();
  loader.load(withToken(`/api/versions/${id}/model.glb`), (gltf) => {
    if (mine !== loadToken) return;
    if (root) scene.remove(root);
    root = gltf.scene;
    scene.add(root);
    $('empty').hidden = true;
    applyShading();
    setupAnimations(gltf);
    frame();
    renderPins();
    hooks.modelLoaded?.forEach((fn) => fn());
  }, undefined, (err) => showError('Modell konnte nicht geladen werden: ' + (err.message || err)));
}

export function resize() {
  const w = vp.clientWidth;
  const h = vp.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(vp);
resize();

// Blender (Z up) <-> glTF/three (Y up)
export const toThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
export const toBlender = (v) => [v.x, -v.z, v.y].map((n) => Math.round(n * 10000) / 10000);

export const pinEls = new Map();
export function visibleNotes() {
  return (ui.state?.annotations || []).filter((n) => n.point && (ui.showResolved || n.status === 'open'));
}
export function renderPins() {
  const layer = $('pins');
  const notes = visibleNotes();
  for (const [id, el] of pinEls) if (!notes.find((n) => n.id === id)) { el.remove(); pinEls.delete(id); }
  notes.forEach((n, i) => {
    let el = pinEls.get(n.id);
    if (!el) {
      el = document.createElement('button');
      el.type = 'button';
      el.className = 'pin';
      el.addEventListener('click', () => document.getElementById('note-' + n.id)?.scrollIntoView({ block: 'nearest' }));
      layer.append(el);
      pinEls.set(n.id, el);
    }
    el.textContent = String(i + 1);
    el.classList.toggle('resolved', n.status !== 'open');
    el.setAttribute('aria-label', `Anmerkung ${i + 1}: ${n.text}`);
    el.dataset.point = JSON.stringify(n.point);
  });
}
export const tmp = new THREE.Vector3();
export function updatePins() {
  const w = vp.clientWidth;
  const h = vp.clientHeight;
  for (const el of pinEls.values()) {
    tmp.copy(toThree(JSON.parse(el.dataset.point))).project(camera);
    const behind = tmp.z > 1;
    el.style.display = behind ? 'none' : '';
    el.style.left = ((tmp.x + 1) / 2 * w) + 'px';
    el.style.top = ((1 - tmp.y) / 2 * h) + 'px';
  }
}
