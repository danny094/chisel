// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { $, api, hooks, isTyping } from '../core.js';
import { camera, loadVersion, renderer, root, scene, vp } from '../scene.js';
import { bvh } from '../paint.js';
import { sm, loadStrandMeshes } from './mesh.js';
import { sc, sculptStatus } from './state.js';
import { th } from './threads.js';
import { addEdge, cubic, fitSpan, straightSpan, project, projectHit, splitEdge, xyz } from './strand-geometry.js';
import { StrandVolume } from './strand-volume.js';
import { framePlane, reflectedCurves } from './strand-features.js';
import { RepeatVolume, isRepeated, sampleCount } from './strand-repetition.js';

const toggle = $('sculptStrand'), panel = $('strandControls'), picker = $('strandPick');
let listed;
const canvas = renderer.domElement;
const ray = new THREE.Raycaster();
const overlay = new THREE.Group();
overlay.renderOrder = 50;
scene.add(overlay);
const volume = new StrandVolume(scene);
const reflectedVolume = new StrandVolume(scene,0x69bcb1);
const repeatedVolume = new RepeatVolume(scene,0xcf825d);
const reflectedRepeat = new RepeatVolume(scene,0x69bcb1);
const PROFILE_LABELS = {round:'Rund',flat:'Flach',stitch:'Steppnaht',zipper:'Reißverschluss',stud:'Nieten'};
const repeatControls = [['spacing',$('strandSpacing'),$('strandSpacingVal')],['size',$('strandSize'),$('strandSizeVal')]];
let repeatEdit;
const profiles = $('strandProfile');
const mirrorMode = $('strandMirror');
const mirrorStatus = $('strandMirrorStatus');
const mirrorLine = new THREE.LineDashedMaterial({color:0xb4e5df,depthTest:false,depthWrite:false});
let mirrorPick, mirrorError;
const lineStyle = { depthTest: false, depthWrite: false };
const quietLine = new THREE.LineBasicMaterial({ color: 0x94664c, ...lineStyle });
const activeLine = new THREE.LineBasicMaterial({ color: 0xf1ab64, ...lineStyle });
const handleMaterial = new THREE.LineBasicMaterial({ color: 0xc7ad90, ...lineStyle });
const draftLine = new THREE.LineDashedMaterial({ color: 0xffdfb6, ...lineStyle });
const pointStyle = { sizeAttenuation: false, alphaTest: 0.5, ...lineStyle };
function marker(round) {
  const source = document.createElement('canvas');
  source.width = source.height = 32;
  const ctx = source.getContext('2d');
  ctx.fillStyle = '#392919';
  if (round) {
    ctx.beginPath(); ctx.arc(16,16,15,0,2*Math.PI); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(16,16,11,0,2*Math.PI); ctx.fill();
  } else {
    ctx.fillRect(2,2,28,28);
    ctx.fillStyle = '#fff'; ctx.fillRect(7,7,18,18);
  }
  return new THREE.CanvasTexture(source);
}
const roundMarker = marker(true);
const pointsMaterial = new THREE.PointsMaterial({ ...pointStyle, color: 0xe4bb95, size: 7, map: roundMarker });
const handlePoints = new THREE.PointsMaterial({ ...pointStyle, color: 0xf5d9ba, size: 7, map: marker(false) });
const selectedMaterial = new THREE.PointsMaterial({ ...pointStyle, color: 0xffe9cb, size: 11, map: roundMarker });
const ringMaterial = new THREE.LineBasicMaterial({ color: 0xfbe1c4, ...lineStyle });
let data, graph, saved, selected = null, gesture = null, branch = null, pending = false, generation = 0;
let drawable = [], pickNodes = [], pickHandles = [], hidden = [];
let queued, frame = 0, radiusEdit = null;
const curveCache = new WeakMap();
const radiusInput = $('strandRadius'), radiusValue = $('strandRadiusVal');
const MIN_RADIUS = 0.007, RADIUS_SPAN = 0.143;
const undo = [], redo = [];
const copy = (g) => g == null ? null : structuredClone(g);
const dirty = () => JSON.stringify(graph) !== JSON.stringify(saved);
let plane, grid;
const support = () => plane || sm.mesh;
function setPlane(size) {
  grid?.removeFromParent();
  for(const obj of [plane,grid]){obj?.geometry.dispose();obj?.material.dispose();}
  plane=grid=null;
  if(!size)return;
  plane=new THREE.Mesh(new THREE.PlaneGeometry(8*size,8*size),new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  plane.geometry.boundsTree=new bvh.MeshBVH(plane.geometry);
  plane.raycast=bvh.acceleratedRaycast;
  grid=new THREE.GridHelper(8*size,64,0xe8af71,0x849298);
  grid.material.transparent=true;
  grid.material.opacity=.36;
  grid.rotation.x=Math.PI/2;
  scene.add(grid);
}
const active = () => sc.strandMode && support()?.visible && !pending;
let projectionWarning = false;
function message(text, err = false) {
  projectionWarning = false;
  sculptStatus(text,err);
}
function projectionStatus(valid) {
  if (!valid && !projectionWarning) {
    message('Strang verlässt die eindeutige Oberfläche.',true);
    projectionWarning = true;
  } else if (valid && projectionWarning) message('');
}

function screen(local, rect = canvas.getBoundingClientRect()) {
  const pt = support().localToWorld(local.clone()).project(camera);
  return new THREE.Vector2(rect.left+(pt.x+1)*rect.width/2, rect.top+(1-pt.y)*rect.height/2);
}

function aim(e, offset) {
  const r = canvas.getBoundingClientRect();
  const x = e.clientX - (offset?.x ?? 0), y = e.clientY - (offset?.y ?? 0);
  ray.setFromCamera(new THREE.Vector2((x-r.left)*2/r.width-1, 1-(y-r.top)*2/r.height), camera);
}

function hit(e, offset) {
  aim(e, offset);
  return ray.intersectObject(support(), false)[0];
}

function localHit(e, g, offset) {
  const h = hit(e, offset);
  if (!h) return null;
  const p = support().worldToLocal(h.point.clone());
  const q = project(support(), p, xyz(g.normal), data.scale);
  return q && q.distanceTo(p) < data.scale*0.001 ? q : null;
}

function addDrawing(points, mat, line = true) {
  if (!points.length) return;
  const geom = new THREE.BufferGeometry().setFromPoints(points.map(p=>support().localToWorld(p.clone())));
  const o = line ? new THREE.Line(geom, mat) : new THREE.Points(geom, mat);
  o.renderOrder = line ? 51 : 52;
  if (mat === draftLine || mat === mirrorLine) o.computeLineDistances();
  overlay.add(o);
}

function radiusRing(center, normal, radius) {
  const u = new THREE.Vector3(0,0,1);
  if (Math.abs(u.dot(normal)) > 0.9) u.set(1,0,0);
  u.cross(normal).normalize();
  const v = normal.clone().cross(u);
  addDrawing(Array.from({length:49}, (_,i) => {
    const a = i*Math.PI/24;
    return center.clone().addScaledVector(u,radius*Math.cos(a)).addScaledVector(v,radius*Math.sin(a));
  }), ringMaterial);
}

function displayRadius() {
  const point = graph?.nodes[selected];
  radiusInput.disabled = pending || !data?.valid || !point || !!gesture || !!branch;
  const ratio = point && data ? THREE.MathUtils.clamp((point[3]/data.scale-MIN_RADIUS)/RADIUS_SPAN,0,1) : 0;
  if (!radiusEdit) radiusInput.value = Math.round(ratio*1000);
  const value = point ? Number(point[3].toPrecision(4)).toLocaleString(document.documentElement.lang,{maximumSignificantDigits:4}) : '—';
  radiusValue.textContent = point ? (point[3]*support().matrixWorld.getMaxScaleOnAxis()*1000)
    .toLocaleString(document.documentElement.lang,{maximumFractionDigits:2})+' mm' : value;
  radiusInput.style.setProperty('--strand-progress', `${ratio*100}%`);
  radiusInput.setAttribute('aria-valuetext', radiusValue.textContent);
}

function projectedCurve(edge, normal, steps) {
  const [a,b] = edge;
  const positions = [graph.nodes[a].slice(0,3), graph.nodes[b].slice(0,3), edge[2], edge[3]];
  const key = positions.flat().concat(graph.normal).join(',');
  const repeated = isRepeated(graph.profile);
  if (repeated) {
    const points = positions.map(xyz);
    const length = points[0].distanceTo(points[2])+points[2].distanceTo(points[3])+points[3].distanceTo(points[1]);
    steps = sampleCount(length,data.scale)-1;
  }
  const prev = curveCache.get(edge);
  if (prev?.mesh === support() && prev.key === key && (repeated ? prev.steps===steps : prev.steps>=steps)) return prev.curve;
  const curve = Array.from({length:steps+1},(_,k)=>{
    const hit = projectHit(support(),cubic(graph,edge,k/steps),normal,data.scale);
    if (!hit) return null;
    hit.point.surfaceNormal = hit.face.normal;
    return hit.point;
  });
  curveCache.set(edge,{mesh:support(),key,steps,curve});
  return curve;
}

function clearOverlay() {
  for (const child of [...overlay.children]) { child.geometry.dispose(); overlay.remove(child); }
  for (const node of hidden) node.visible = true;
  hidden = [];
}

function render() {
  toggle.setAttribute('aria-pressed', String(!!sc.strandMode));
  if(panel.hidden===!!sc.strandMode){
    panel.hidden=!sc.strandMode;
    $('sculptTools').classList.toggle('strandEditing',!!sc.strandMode);
    $('sculptTools').scrollTop=0;
  }
  const en=window.chiselLang==='en';
  $('strandWho').textContent=data?.mesh || (en?'New strand':'Neuer Strang');
  $('strandTarget').textContent=data?.free?(en?'Free · XZ plane · Y = 0':'Frei · Arbeitsebene XZ · Y = 0'):(en?'Target · ':'Ziel · ')+sm.obj;
  if (listed !== data?.strands) {
    listed = data?.strands;
    picker.replaceChildren(new Option('Neuer Strang','new'),...(listed || []).map(s=>new Option(s.name,s.id)));
  }
  picker.value = data?.strand ?? 'new';
  $('strandPickRow').hidden = !data?.strands.length;
  picker.disabled = $('strandNew').disabled = pending || !!gesture || !!branch || !!radiusEdit || !!repeatEdit;
  $('strandUndo').disabled = pending || !undo.length || !!gesture;
  $('strandRedo').disabled = pending || !redo.length || !!gesture;
  displayRadius();
  const blocked = !graph?.edges.length || !data?.valid || pending || !!gesture || !!branch || !!radiusEdit;
  const profile = graph?.profile ?? 'round';
  const repeated = isRepeated(profile);
  $('strandProfileName').textContent = PROFILE_LABELS[profile];
  $('strandRepeat').hidden = !repeated;
  $('strandRepeatStatus').textContent = '';
  for (const [key,field,label] of repeatControls) {
    const value = graph?.repeat?.[key] ?? 1;
    field.disabled = blocked || !!mirrorPick;
    if (repeatEdit?.field!==field) field.value=value;
    label.textContent = value.toLocaleString(document.documentElement.lang,{maximumFractionDigits:2})+'×';
  }
  for (const btn of profiles.querySelectorAll('button')) {
    btn.disabled = blocked || !!mirrorPick;
    btn.setAttribute('aria-pressed',String(btn.dataset.strandProfile === profile));
  }
  mirrorMode.disabled = blocked;
  mirrorMode.value = mirrorPick ? 'points' : graph?.mirror?.mode ?? 'off';
  mirrorStatus.textContent = '';
  clearOverlay();
  drawable = []; pickNodes = []; pickHandles = [];
  if (sc.strandMode && support() && graph && data?.valid) {
    support().updateMatrixWorld();
    const normal = xyz(graph.normal);
    let valid = true;
    const preview = gesture?.type === 'branch' ? gesture.index : branch?.end;
    const steps = gesture || branch ? 16 : 40;
    const anchors = [];
    for (const edge of graph.edges) {
      const curve = projectedCurve(edge,normal,steps);
      const [a,b] = edge;
      anchors[a] ??= curve[0];
      anchors[b] ??= curve.at(-1);
      if (curve.some(p=>!p)) { valid = false; drawable.push([]); continue; }
      drawable.push(curve);
      const lifted = curve.map(p=>p.clone().addScaledVector(normal,data.scale*0.003));
      const highlighted = a === selected || b === selected;
      if (preview === b) {
        const worldRadius = graph.nodes[b][3]*support().matrixWorld.getMaxScaleOnAxis();
        draftLine.dashSize = worldRadius*0.5;
        draftLine.gapSize = worldRadius*0.35;
      }
      addDrawing(lifted,preview === b ? draftLine : highlighted ? activeLine : quietLine);
    }
    if (!valid) projectionStatus(false);
    const flat = profile === 'flat';
    let shown = false;
    if (repeated) {
      volume.clear();
      try {
        shown = valid && repeatedVolume.update(support(),graph,drawable,data.scale);
      } catch (error) {
        $('strandRepeatStatus').textContent = error.message;
        valid = false;
      }
      if (!shown) repeatedVolume.clear();
    } else {
      repeatedVolume.clear();
      shown = volume.update(support(),graph.edges,graph.nodes,drawable,normal,data.scale,flat);
    }
    if (shown) {
      root?.traverse(o => {
        if (data.mesh && (o.userData?.name || o.name) === data.mesh && o.visible) {
          o.visible = false; hidden.push(o);
        }
      });
    }
    let mirror = graph.mirror && reflectedCurves(support(),graph,drawable,data.scale);
    if (repeated) {
      reflectedVolume.clear();
      try {
        if (mirror && shown) reflectedRepeat.update(support(),graph,mirror.curves,data.scale,true,drawable);
        else mirror = null;
      } catch (error) {
        $('strandRepeatStatus').textContent = error.message;
        mirror = null;
      }
      if (!mirror) reflectedRepeat.clear();
    } else {
      reflectedRepeat.clear();
      if (mirror) reflectedVolume.update(support(),graph.edges,graph.nodes,mirror.curves,mirror.normal,data.scale,flat);
      else reflectedVolume.clear();
    }
    if (mirror) for (const curve of mirror.curves) addDrawing(curve,mirrorLine);
    if (graph.mirror || mirrorPick) drawMirrorGuide();
    if (mirrorError) mirrorStatus.textContent = mirrorError;
    else if (mirrorPick) mirrorStatus.textContent = mirrorPick.a ? 'B · Rechte Rahmenkante einrasten' : 'A · Linke Rahmenkante einrasten';
    else if (graph.mirror) mirrorStatus.textContent = mirror ? 'Spiegelvorschau · beide Hälften bleiben getrennt' :
      'Die Spiegelung passt nicht eindeutig auf dieselbe Oberfläche.';
    valid &&= !graph.mirror || !!mirror;
    pickNodes = graph.nodes.map((point,i)=>anchors[i] ?? xyz(point));
    addDrawing(pickNodes.filter((_,i)=>i!==selected), pointsMaterial, false);
    if (selected != null && pickNodes[selected]) {
      radiusRing(pickNodes[selected],normal,graph.nodes[selected][3]);
      addDrawing([pickNodes[selected]], selectedMaterial, false);
      graph.edges.forEach((edge,i) => {
        const j = edge[0] === selected ? 2 : edge[1] === selected ? 3 : null;
        if (j === null) return;
        const p = xyz(edge[j]);
        pickHandles.push({i,j,p});
        addDrawing([pickNodes[selected],p], handleMaterial);
      });
      addDrawing(pickHandles.map(h=>h.p), handlePoints, false);
    }
    $('strandSave').disabled = pending || !(dirty() || data.recovered) || !valid || !graph.edges.length || !!gesture || !!branch || !!radiusEdit || !!mirrorPick || !!repeatEdit;
  } else {
    volume.clear();
    reflectedVolume.clear();
    repeatedVolume.clear();
    reflectedRepeat.clear();
    $('strandSave').disabled = true;
  }
}

function remember(before) {
  if (JSON.stringify(before) === JSON.stringify(graph)) return;
  undo.push(before); if (undo.length > 30) undo.shift();
  redo.length = 0;
}

function history(from,to) {
  cancel();
  if (!active() || !from.length) return;
  to.push(copy(graph)); graph = from.pop(); selected = null;
  render();
}

function end() {
  generation++; cancel(); setPlane(null);sm.freePlane=false;sm.chosenStrand=null; sc.strandMode = false; graph = saved = data = null;
  selected = null; pending = false; undo.length = redo.length = 0;
  render(); sc.onChange?.();
}

async function enter(strand='new',free=!!sm.freePlane) {
  if (sm.draft || sm.isolation || !support() || sc.dirty || sc.busy || th.on || sc.ballMode) {
    message('Sculpt zuerst bestätigen oder das aktive Werkzeug beenden.', true); return;
  }
  const ticket = ++generation, mesh = support();
  pending = true;
  render();
  try {
    const query = new URLSearchParams({object:free?'':sm.obj});
    if(free) query.set('scale',sm.mesh?new THREE.Box3().setFromObject(sm.mesh).getSize(new THREE.Vector3()).length()/2:1);
    if (strand !== undefined) query.set('strand',strand);
    const state = await api('/api/sculpt/strand?'+query);
    if (ticket !== generation || !sc.on || mesh !== support()) return;
    if (!free && state.binding !== sm.strandBinding) {
      message('Das Sculpt-Netz ist nicht mehr aktuell. Öffne das Basisobjekt erneut.',true);
      return;
    }
    cancel(); undo.length = redo.length = 0;
    setPlane(free?state.scale:null);
    sm.freePlane=free;sm.chosenStrand=state.strand;
    data = state; graph = copy(data.graph); saved = copy(graph); sc.strandMode = true;
    if(free) message(window.chiselLang==='en'?'Free · XZ plane · Y = 0':'Frei · Arbeitsebene XZ · Y = 0');
    else if (!data.valid) message('Dieser Strang passt nicht mehr auf die Oberfläche. „+ Neuer Strang“ setzt einen neuen.',true);
    else if (data.stale) message('Gespeicherte Stränge passen nicht mehr auf die Oberfläche. Ziehen: neuen Strang setzen.',true);
    else message(data.recovered ? 'Alte Strangbindung als Vorschau. Speichern übernimmt sie.' :
      'Ziehen: Strang setzen. Doppelklick: Ast ansetzen.');
  } catch(e) {
    if (ticket === generation) message(e.message,true);
  } finally {
    if (ticket === generation) { pending = false; render(); sc.onChange?.(); }
  }
}

function cancel() {
  projectionStatus(true);
  clearQueued();
  mirrorPick = mirrorError = null;
  if (repeatEdit) { graph = repeatEdit.before; repeatEdit = null; }
  if (radiusEdit) { graph = radiusEdit.before; radiusEdit = null; }
  if (gesture) graph = gesture.before;
  else if (branch) graph = branch.before;
  const id = gesture?.id;
  gesture = branch = null; selected = null;
  if (id != null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function closest(items, e, position, radius=11) {
  const p = new THREE.Vector2(e.clientX,e.clientY);
  let index = -1;
  const rect = canvas.getBoundingClientRect();
  items.forEach((item,i) => {
    const distance = screen(position(item),rect).distanceTo(p);
    if (distance < radius) { index = i; radius = distance; }
  });
  return index;
}

function pickSegment(e) {
  const p = new THREE.Vector2(e.clientX,e.clientY);
  let best = 13, result = null;
  const rect = canvas.getBoundingClientRect();
  drawable.forEach((curve,index) => {
    for (let k=1;k<curve.length;k++) {
      const a=screen(curve[k-1],rect), delta=screen(curve[k],rect).sub(a);
      const t=THREE.MathUtils.clamp(p.clone().sub(a).dot(delta)/Math.max(1e-10,delta.lengthSq()),0,1);
      const d=p.distanceTo(a.addScaledVector(delta,t)), u=(k-1+t)/(curve.length-1);
      if (d<best && u>0.045 && u<0.955) { best=d; result={index,u}; }
    }
  });
  return result;
}

function consume(e) { e.preventDefault(); e.stopImmediatePropagation(); }

vp.addEventListener('pointerdown', e => {
  if (!sc.strandMode || e.button !== 0 || e.target !== canvas) return;
  consume(e);
  if (!active() || !data.valid || gesture) return;
  if (mirrorPick) { pickMirror(e); return; }
  finishRadius();
  finishRepeat();
  clearQueued();
  let op, before = copy(graph);
  const pointer = new THREE.Vector2(e.clientX,e.clientY);
  const h = closest(pickHandles,e,h=>h.p,9);
  const i = closest(pickNodes,e,p=>p,10);
  const useHandle = h >= 0 && (i < 0 || screen(pickHandles[h].p).distanceTo(pointer) < screen(pickNodes[i]).distanceTo(pointer));
  if (branch) {
    op = {type:'branch', index:branch.end}; before=branch.before;
    branch=null;
  } else if (useHandle) {
    const handle=pickHandles[h], world=support().localToWorld(handle.p.clone());
    const n=camera.getWorldDirection(new THREE.Vector3());
    op={type:'handle', ...handle, offset:pointer.clone().sub(screen(handle.p)),
      plane:new THREE.Plane().setFromNormalAndCoplanarPoint(n,world)};
  } else if (i >= 0) {
    op={type:'node',index:i,offset:pointer.clone().sub(screen(pickNodes[i])),
      anchor:pickNodes[i].clone(),original:xyz(graph.nodes[i])};
    selected=i;
  } else {
    const h = hit(e);
    if(h && !plane && root){
      const surfaces=[];
      root.traverseVisible(o=>{if(o.isMesh&&!sm.strands.has(o.userData?.name||o.name))surfaces.push(o);});
      if(ray.intersectObjects(surfaces,false)[0]?.distance<h.distance-1e-6)return;
    }
    if(graph && h) {
      if(dirty()){message('Strang zuerst speichern oder verwerfen.',true);return;}
      before = graph = saved = selected = sm.chosenStrand = null;
      undo.length = redo.length = 0;
      data = {...data,strand:null,mesh:null,recovered:false};
    }
    if (!h || !h.face) return;
    graph = {nodes:[],edges:[],normal:h.face.normal.clone().normalize().toArray()};
    const p = localHit(e,graph);
    if (!p) { graph=null; return; }
    graph.nodes.push([...p.toArray(),data.scale*0.065]);
    op={type:'branch', index:addEdge(graph,0,p,data.scale*0.027)};
  }
  if (op.type !== 'handle' && straightSpan(graph,data.scale)) {
    const other = xyz(graph.nodes[1-op.index]);
    const fixed = projectHit(support(),other,xyz(graph.normal),data.scale);
    if (fixed && fixed.point.distanceTo(other)<data.scale*0.001) op.fixed = fixed;
  }
  gesture={...op,before,id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
  canvas.setPointerCapture(e.pointerId);
  render();
}, true);

function move(e, op) {
  if (op.type === 'handle') {
    aim(e, op.offset);
    const hit = ray.ray.intersectPlane(op.plane,new THREE.Vector3());
    if (hit) graph.edges[op.i][op.j]=support().worldToLocal(hit).toArray();
    return !!hit;
  }
  if (op.fixed) {
    const h = hit(e,op.offset);
    if (!h?.face) return false;
    const end = support().worldToLocal(h.point.clone());
    const fit = fitSpan(support(),op.fixed,end,h.face.normal,data.scale);
    if (!fit) return false;
    graph.normal = fit.normal;
    graph.nodes[op.index] = [...end.toArray(),graph.nodes[op.index][3]];
    const edge = graph.edges[0];
    if (edge[0] === op.index) fit.handles.reverse();
    [edge[2],edge[3]] = fit.handles;
    return true;
  }
  const p=localHit(e,graph,op.offset);
  if (!p) return false;
  if (op.anchor) p.add(op.original).sub(op.anchor);
  const node = graph.nodes[op.index], delta = p.clone().sub(xyz(node));
  graph.nodes[op.index]=[...p.toArray(),node[3]];
  for (const edge of graph.edges) {
    if (op.type==='branch' && edge[1]===op.index) {
      const a=xyz(graph.nodes[edge[0]]);
      edge[2]=a.clone().lerp(p,1/3).toArray(); edge[3]=a.lerp(p,2/3).toArray();
    } else {
      if (edge[0]===op.index) edge[2]=xyz(edge[2]).add(delta).toArray();
      if (edge[1]===op.index) edge[3]=xyz(edge[3]).add(delta).toArray();
    }
  }
  return true;
}

function clearQueued() {
  if (frame) cancelAnimationFrame(frame);
  frame = 0; queued = null;
}

function moveChecked(e,op) {
  const changed = move(e,op);
  if (!changed || projectionWarning) projectionStatus(changed);
  return changed;
}

function updateDrag(e) {
  if (!gesture) return branch && move(e,{type:'branch',index:branch.end});
  if (!gesture.moved && Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y) < 1) return false;
  const changed = moveChecked(e,gesture);
  gesture.moved ||= changed;
  return changed;
}

vp.addEventListener('pointermove', e => {
  if (!active() || (!gesture && !branch) || (gesture && gesture.id!==e.pointerId)) return;
  if (gesture) consume(e);
  queued = e;
  if (frame) return;
  frame = requestAnimationFrame(() => {
    const event = queued; frame = 0; queued = null;
    if (active() && event && updateDrag(event)) render();
  });
}, true);

vp.addEventListener('pointerup', e => {
  if (!gesture || gesture.id!==e.pointerId) return;
  consume(e);
  clearQueued();
  const op=gesture;
  const applied = op.type==='branch' ? moveChecked(e,op) : updateDrag(e);
  gesture=null;
  if ((applied || op.moved) && (op.type!=='branch' ||
      xyz(graph.nodes[graph.edges.find(x=>x[1]===op.index)[0]]).distanceTo(xyz(graph.nodes[op.index]))>data.scale*0.012)) {
    remember(op.before); selected=op.index ?? selected;
    if(op.type==='branch')sc.onChange?.();
  } else graph=op.before;
  render();
}, true);
for (const name of ['pointercancel','lostpointercapture']) {
  vp.addEventListener(name, e => { if (gesture?.id === e.pointerId) { cancel(); render(); } }, true);
}
vp.addEventListener('dblclick', e => {
  if (!active() || !graph || !data.valid || branch || mirrorPick || graph.nodes.length>11 || e.target!==canvas) return;
  const match=pickSegment(e);
  if (!match) return;
  consume(e);
  const before=copy(graph), j=splitEdge(graph,match.index,match.u);
  const end=addEdge(graph,j,xyz(graph.nodes[j]),Math.max(data.scale*MIN_RADIUS,graph.nodes[j][3]*0.55));
  branch={before,end}; selected=end;
  message('Ast ziehen und mit Klick bestätigen. Esc bricht ab.');
  render();
}, true);

toggle.addEventListener('click', () => {
  if (!sc.strandMode) { if (!pending) enter(); }
  else if (!dirty() && !pending) end();
  else message('Strang zuerst speichern oder verwerfen.',true);
});
function mirrorBounds() {
  if (!support().geometry.boundingBox) support().geometry.computeBoundingBox();
  return support().geometry.boundingBox;
}

function drawMirrorGuide() {
  const plane = graph.mirror;
  const markers = mirrorPick ? [mirrorPick.a].filter(Boolean) : plane.a ? [xyz(plane.a),xyz(plane.b)] : [];
  addDrawing(markers,selectedMaterial,false);
  if (!plane || mirrorPick) return;
  const {min,max} = mirrorBounds();
  const y = markers.length ? (markers[0].y+markers[1].y)/2 : (min.y+max.y)/2;
  mirrorLine.dashSize = data.scale*0.025;
  mirrorLine.gapSize = data.scale*0.013;
  addDrawing([new THREE.Vector3(plane.x,y,min.z),new THREE.Vector3(plane.x,y,max.z)],mirrorLine);
}

function pickMirror(e) {
  const h = hit(e);
  const face = h?.face;
  if (!face) return;
  const position = support().geometry.getAttribute('position');
  const candidates = [face.a,face.b,face.c].map(id=>new THREE.Vector3().fromBufferAttribute(position,id));
  const index = closest(candidates,e,p=>p,15);
  if (index < 0) {
    mirrorError = 'Wähle einen Mesh-Punkt an der Rahmenkante.';
  } else if (!mirrorPick.a) {
    mirrorPick.a = candidates[index];
    mirrorError = null;
  } else {
    const plane = framePlane(mirrorPick.a,candidates[index],data.scale);
    if (!plane) mirrorError = 'A und B brauchen dieselbe lokale Höhe und Tiefe.';
    else setMirror(plane);
  }
  render();
}

function setMirror(plane) {
  const before = copy(graph);
  mirrorPick = mirrorError = null;
  if (plane) graph.mirror = plane;
  else delete graph.mirror;
  remember(before);
}

mirrorMode.addEventListener('change', () => {
  if (!active() || !graph?.edges.length || mirrorMode.disabled) return;
  if (mirrorMode.value === 'points') {
    mirrorPick = {}; mirrorError = null;
  } else if (mirrorMode.value === 'center') {
    const {min,max} = mirrorBounds();
    setMirror({mode:'center',x:(min.x+max.x)/2});
  } else setMirror(null);
  render();
});

for (const btn of profiles.querySelectorAll('button')) btn.addEventListener('click', () => {
  if (!active() || btn.disabled || !graph) return;
  const before = copy(graph);
  const profile = btn.dataset.strandProfile;
  if (profile === 'round') delete graph.profile;
  else graph.profile = profile;
  remember(before);
  profiles.open = false;
  render();
});

function selectStrand(strand) {
  if (pending || gesture || branch || radiusEdit || repeatEdit || strand === (data?.strand ?? 'new')) return;
  if (dirty()) {
    message('Strang zuerst speichern oder verwerfen.',true);
    render();
    return;
  }
  enter(strand);
}
picker.addEventListener('change', () => selectStrand(picker.value));
$('strandNew').addEventListener('click', () => selectStrand('new'));
$('strandDiscard').addEventListener('click', () => { if (!pending) end(); });
$('strandUndo').addEventListener('click', () => history(undo,redo));
$('strandRedo').addEventListener('click', () => history(redo,undo));
function finishRepeat() {
  if (!repeatEdit) return;
  remember(repeatEdit.before);
  repeatEdit = null;
  render();
}
for (const [key,field] of repeatControls) {
  field.addEventListener('input', () => {
    if (!active() || field.disabled || !graph) return;
    repeatEdit ??= {before:copy(graph),field};
    graph.repeat = {...graph.repeat,[key]:field.valueAsNumber};
    render();
  });
  field.addEventListener('change',finishRepeat);
  field.addEventListener('blur',finishRepeat);
  field.addEventListener('pointercancel', () => {
    if (repeatEdit) { cancel(); render(); }
  });
}
function finishRadius() {
  if (!radiusEdit) return;
  remember(radiusEdit.before);
  radiusEdit = null;
  render();
}
radiusInput.addEventListener('input', () => {
  if (!active() || radiusInput.disabled || !graph?.nodes[selected]) return;
  radiusEdit ??= { before:copy(graph) };
  graph.nodes[selected][3]=data.scale*(MIN_RADIUS+RADIUS_SPAN*radiusInput.valueAsNumber/1000);
  render();
});
radiusInput.addEventListener('change',finishRadius);
radiusInput.addEventListener('blur',finishRadius);
radiusInput.addEventListener('pointercancel', () => {
  if (radiusEdit) { cancel(); render(); }
});
$('strandSave').addEventListener('click', async () => {
  if (!active() || $('strandSave').disabled) return;
  const ticket=generation;
  pending=true; sc.busy=true; render(); sc.onChange?.();
  try {
    const result=await api('/api/sculpt/strand',{method:'POST',body:JSON.stringify({
      object:data.free?'':sm.obj,scale:data.scale,uid:data.uid,strand:data.strand,graph,binding:data.binding,version:data.version,recover:!!data.recovered,
    })});
    if (ticket!==generation) return;
    data.version=result.version; data.mesh=result.mesh; data.strand=result.strand;
    data.strands=result.strands; data.recovered=false; saved=copy(graph);
    sm.chosenStrand=result.strand;
    await loadStrandMeshes();
    loadVersion(result.version);
    message('Strang gespeichert.');
  } catch(e) { if (ticket===generation) message(e.message,true); }
  finally { if(ticket===generation) { pending=false; sc.busy=false; render(); sc.onChange?.(); } }
});
window.addEventListener('keydown',e=>{
  if (!sc.strandMode || (isTyping(e.target) && e.target!==radiusInput && !repeatControls.some(([,field])=>field===e.target))) return;
  const key=e.key.toLowerCase();
  if (key==='escape') {
    consume(e);
    if (gesture || branch || radiusEdit || repeatEdit || mirrorPick) { cancel(); render(); }
  }
  else if ((e.ctrlKey||e.metaKey)&&(key==='z'||key==='y')) {
    consume(e); if (key==='y'||e.shiftKey) history(redo,undo); else history(undo,redo);
  }
},true);
(hooks.webglPause ||= []).push(()=>{ if(sc.strandMode) { cancel(); render(); } });
(hooks.modelLoaded ||= []).push(()=>{ if(sc.strandMode) render(); });
hooks.openStrand = enter;
hooks.leaveStrand = () => {
  if (!sc.strandMode) return true;
  if (pending || dirty()) { message('Strang zuerst speichern oder verwerfen.',true); return false; }
  end(); return true;
};
