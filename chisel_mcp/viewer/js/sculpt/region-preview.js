// SPDX-License-Identifier: AGPL-3.0-or-later
import * as THREE from 'three';
import { $, api, hooks } from '../core.js';
import { loadVersion } from '../scene.js';
import { changed, loadMesh, sm } from './mesh.js';
import { sc, sculptStatus } from './state.js';
import { remapSelection, reason } from './handoff.js';
import { activeMask, isolate } from './mask-surface.js';
import { setBand } from './mask-band.js';
import { setNetMenu } from './studio.js';

const text = (de,en) => window.chiselLang === 'en' ? en : de;
const set = (id,de,en) => { $(id).textContent = text(de,en); };
const dialog = $('scRegion'), slider = $('scDensity'), apply = $('scAccept');
const post = (path,body) => api('/api/sculpt/remesh'+path,{method:'POST',body:JSON.stringify(body)});
const cancel = ticket => { if (ticket) post('/cancel',{ticket}).catch(()=>{}); };
const scope = () => text('Alle ungeschützten Flächen','All unprotected faces');
const button = $('sculptRemesh');
const local = $('scLocal');
const chosen = () => activeMask(sm)?.id === sm.wheelMaskId ? activeMask(sm) : null;
$('scLocalLaunch').onchange = e => {
  e.target.checked = false;
  if (sc.on && !sc.busy && sm.mesh && !sc.strandMode && !sm.draft) openRegion(true);
};
let refresh = 0, timer, pending, overlay, source, applying = false;

export const hasProtection = () => !!(sm.namedLocks || sm.native);
export function syncScope() {
  const on = !!sm.mesh && hasProtection();
  $('scLocalLaunch').querySelector('span').textContent = text('Nur Maskenbereich','Mask area only');
  $('scLocalLaunch').querySelector('input').disabled = !!(sm.draft || sc.busy || sc.strandMode || !sm.mesh);
  const menu = $('sculptNetMenu');
  if (on !== menu.classList.contains('free')) {
    menu.classList.toggle('free',on);
    $('scFreeScope').hidden = !on;
    $('scFreeScope').textContent = scope();
    if (on) {
      button.dataset.oldText = button.textContent;
      button.dataset.oldTitle = button.title;
    }
    button.textContent = on ? text('Vorschau','Preview') : button.dataset.oldText;
    button.title = on ? scope() : button.dataset.oldTitle;
  }
}

function clear() {
  if (!overlay) return;
  overlay.removeFromParent();
  for (const child of overlay.children) {
    if (child.isInstancedMesh) child.dispose();
    child.geometry.dispose();
    child.material.dispose();
  }
  overlay = null;
  source.mesh.visible = source.visible;
}

const unpack = (type,str) => new type(Uint8Array.from(atob(str),c=>c.charCodeAt(0)).buffer);
function show(data) {
  const pos = new THREE.BufferAttribute(unpack(Float32Array,data.verts),3);
  const index = unpack(Uint32Array,data.tris), keep = unpack(Uint8Array,data.flags);
  const lists = [[],[]];
  for (let j=0; j<keep.length; j++) lists[keep[j]].push(index[3*j],index[3*j+1],index[3*j+2]);
  overlay = new THREE.Group();
  overlay.matrixAutoUpdate = false;
  overlay.matrix.copy(source.mesh.matrix);
  for (const [i,list] of lists.entries()) {
    const geo = new THREE.BufferGeometry().setAttribute('position',pos).setIndex(list);
    geo.computeVertexNormals();
    const mat = new THREE.MeshMatcapMaterial({color:local.checked?(i?0xb8b8bd:0x375860):(i?0x9974dd:0xb8b8bd),side:THREE.DoubleSide,
      polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
    overlay.add(new THREE.Mesh(geo,mat));
    if (local.checked && i) continue;
    const wire = new THREE.MeshBasicMaterial({color:local.checked?0x95efdf:0x201c26,transparent:true,opacity:local.checked?.69:.23,wireframe:true});
    overlay.add(new THREE.Mesh(geo,wire));
  }
  const xyz = unpack(Float32Array,data.seam);
  if (xyz.length) {
    // One short depth-tested dash per welded edge. Native GL lines
    // are only a single device pixel on Retina displays.
    const dashes = new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,6),
      new THREE.MeshBasicMaterial({color:0xffcf72}),xyz.length/6);
    const transform = new THREE.Object3D(), up = new THREE.Vector3(0,1,0);
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    const width = source.mesh.geometry.boundingSphere.radius * .006;
    for (let i=0; i<xyz.length; i+=6) {
      a.fromArray(xyz,i); b.fromArray(xyz,i+3);
      transform.position.lerpVectors(a,b,.5);
      transform.scale.set(width,a.distanceTo(b)*.68,width);
      transform.quaternion.setFromUnitVectors(up,b.sub(a).normalize());
      transform.updateMatrix();
      dashes.setMatrixAt(i/6,transform.matrix);
    }
    overlay.add(dashes);
  }
  source.mesh.parent.add(overlay);
  source.mesh.visible = false;
}

function reset() {
  clearTimeout(timer);
  refresh++;
  clear();
  hooks.groomSeam?.(null);
  cancel(pending?.ticket);
  pending = null;
  apply.disabled = true;
}

function close() {
  reset();
  dialog.close();
  source = null;
  sc.busy = false;
  sc.onChange?.();
}
function failed(message) {
  $('scLegend').hidden = true;
  const tuft=message.match(/Groom .*Tuft (\d+):/);
  if(tuft){
    hooks.groomSeam?.(Number(tuft[1]));
    set('scProtected','Haarbindung unklar','Ambiguous hair binding');
    $('scResult').textContent=message;
    return;
  }
  const full = message.includes('No free faces');
  const seam = message.includes('Cannot join');
  const limited = message.includes('too large') || message.includes('No safe change');
  $('scFine').hidden = !limited;
  if (message.includes('Soft mask')) {
    set('scProtected','Weicher Maskenrand','Soft mask boundary');
    set('scResult','Maske mit 0 oder 100 % Gewicht verwenden.','Use a mask with only 0 or 100% weights.');
  } else if (message.includes('Source exceeds')) {
    set('scProtected','Ausgangsnetz zu groß','Source mesh too large');
    set('scResult','Maximal 240.000 Dreiecke im gesamten Netz.','Maximum 240,000 triangles on the entire mesh.');
  } else if (message.includes('Another protection')) {
    set('scProtected','Geschützter Bereich betroffen','Protected area affected');
    set('scResult','Ein anderer Schutz reicht in die Auswahl. Den Maskenbereich verkleinern.','Another protection overlaps. Reduce the selected area.');
  } else if (message.includes('Cannot transfer saved mask: ')) {
    $('scProtected').textContent = text('Maske gefährdet · ','Mask at risk · ')+message.split('Cannot transfer saved mask: ').pop();
    set('scResult','Gewichte nicht sicher übertragbar. Bereich ändern.','Cannot transfer weights safely. Change the area.');
  } else if (full) {
    set('scProtected','Keine freien Flächen','No free faces');
    set('scResult','Alle Flächen sind geschützt. Prüfe den Schutz in den Masken.','All faces are protected. Check mask protection.');
  } else if (seam) {
    set('scProtected','Anschluss nicht sicher','Unsafe boundary');
    set('scResult','Prüfe den Maskenrand und das Netz auf offene oder überlappende Stellen.','Check the mask boundary and mesh for openings or overlaps.');
  } else {
    set('scProtected','Remesh gestoppt','Remesh stopped');
    if (message.includes('too large')) set('scResult','Vorschau zu groß. Verringere die Auflösung.','Preview too large. Reduce the resolution.');
    else if (limited) set('scResult','Keine Änderung bei dieser Auflösung.','No change at this resolution.');
    else if (message.includes('Cannot preserve')) set('scResult','Die Netzdaten lassen sich nicht sicher erhalten.','Mesh data cannot be preserved safely.');
    else $('scResult').textContent = reason({message});
  }
}

function queue(delay) {
  reset();
  $('scFine').hidden = false;
  const id = refresh;
  const resolution = Number(slider.value);
  $('scValue').textContent = resolution+' · '+(resolution<32 ? text('Grob','Coarse') : resolution<96 ? text('Mittel','Medium') : text('Fein','Fine'));
  $('scLegend').hidden = true;
  set('scProtected','Vorschau wird berechnet …','Preparing preview …');
  $('scResult').textContent = scope();
  timer = setTimeout(async()=>{
    const body = {...source.body,...source.scope,resolution};
    try {
      const data = await post('/preview',source.delta ? {...body,changed:source.delta} : body);
      if (id !== refresh) return cancel(data.ticket);
      pending = {...body,ticket:data.ticket};
      source.remap = data.editMap && remapSelection(data.editMap);
      show(data);
      if(data.groom)hooks.groomSeam?.(0);
      const groom=data.groom ? ' · Groom ✓ '+data.groom+' / '+data.groom : '';
      $('scLegend').hidden = false;
      $('scStitch').hidden = !data.seam;
      if (local.checked) {
        set('scProtected','Gestrichelt · Fester Anschlussrand','Dashed · Fixed boundary');
        $('scResult').textContent = source.scope.releaseOnce ?
          source.row.name+text(' einmalig freigegeben',' released once') : source.row.name;
        $('scResult').textContent+=groom;
        noteSelection();
        apply.disabled = false;
        return;
      }
      const n = sm.savedMasks.parts[sm.obj]?.masks.filter(m=>m.enabled).length || 0;
      const labels = [];
      if (n) labels.push(n+text(n===1?' Maske':' Masken',n===1?' mask':' masks'));
      if (sm.native) labels.push(text('Blender-Maske','Blender mask'));
      $('scProtected').textContent = text('Geschützt · ','Protected · ')+labels.join(' + ');
      $('scResult').textContent = text('Nur freie Flächen neu vernetzen','Remesh free faces only')+
        ' · '+ (data.faces-data.fixed)+' / '+data.faces;
      noteSelection();
      $('scResult').textContent+=groom;
      apply.disabled = false;
    } catch (error) {
      if (id===refresh) { reset(); failed(error.message); }
    }
  },delay);
}

function noteSelection() {
  if (source.remap?.lost) $('scResult').textContent += text(' · Ersetzte Edit-Elemente verlieren ihre Auswahl.',' · Replaced Edit elements will be deselected.');
}
function switchScope() {
  reset();
  const on = local.checked;
  source.row = on ? chosen() : null;
  source.scope = null;
  dialog.classList.toggle('local',on);
  $('scFine').hidden = $('scLegend').hidden = true;
  $('scTarget').textContent = sm.obj+' / '+(on ? source.row?.name || '–' : scope());
  set('scLevel',on?'Innenauflösung':'Auflösung',on?'Interior resolution':'Resolution');
  set('scViolet',on?'Nur im Inneren':'Unveränderte Flächen',on?'Interior only':'Unchanged faces');
  set('scStitch',on?'Die Kanten am Rand bleiben erhalten.':'Naht bleibt verschweißt',on?'Boundary edges stay fixed.':'Seam stays welded');
  set('scAccept','Anwenden','Apply');
  if (on && !source.row) {
    set('scProtected','Keine gespeicherte Maske ausgewählt','No saved mask selected');
    set('scResult','Unter „Teile“ eine gespeicherte Maske aktivieren.','Select a saved mask under Parts.');
    return;
  }
  if (on && source.row.enabled) {
    $('scProtected').textContent = source.row.name+text(' geschützt',' protected');
    set('scResult','Nur für diesen Remesh freigeben. Der Pinselschutz bleibt danach aktiv.','Release for this remesh only. Brush protection stays on afterwards.');
    set('scAccept','Einmalig freigeben','Release once');
    apply.disabled = false;
    return;
  }
  if (on) source.scope = {localMask:source.row.id,releaseOnce:false};
  queue(0);
}
local.onchange = () => {
  if (!local.checked && !hasProtection()) { close(); setNetMenu(true); return; }
  switchScope();
};

export function openRegion(only = false) {
  if (hooks.sculptStrokeActive?.()) return;
  setNetMenu(false);
  sc.busy = true;
  sc.onChange?.();
  source = {mesh:sm.mesh,visible:sm.mesh.visible,delta:sc.dirty?changed():null,
    isolated:!!sm.isolation,band:!!sm.isolation?.band,
    body:{object:sm.obj,revision:sm.revision,generation:sm.savedMasks.generation}};
  set('scLocalOnly','Nur Maskenbereich','Mask area only');
  $('scTarget').textContent = sm.obj+' / '+scope();
  set('scLevel','Auflösung','Resolution');
  set('scLo','Gröber','Coarser');
  set('scHi','Feiner','Finer');
  set('scViolet','Unveränderte Flächen','Unchanged faces');
  set('scStitch','Naht bleibt verschweißt','Seam stays welded');
  set('scBack','Abbrechen','Cancel');
  set('scAccept','Anwenden','Apply');
  $('scFine').hidden = false;
  dialog.showModal();
  const box = $('sculptNetBtn').getBoundingClientRect();
  dialog.style.left = Math.max(8,Math.min(box.left,innerWidth-dialog.offsetWidth-8))+'px';
  dialog.style.top = (box.bottom+6)+'px';
  local.checked = only;
  switchScope();
}

window.addEventListener('keydown',e=>{
  if (!dialog.open) return;
  e.stopImmediatePropagation();
  if (e.key==='Escape') {
    e.preventDefault();
    if (!applying) close();
  }
},true);
dialog.addEventListener('cancel',e=>{ e.preventDefault(); if (!applying) close(); });
$('scBack').onclick = close;
slider.oninput = ()=>queue(230);
apply.onclick = async()=>{
  if (applying || !source) return;
  if (local.checked && source.row?.enabled && !source.scope) {
    source.scope = {localMask:source.row.id,releaseOnce:true};
    set('scAccept','Anwenden','Apply');
    queue(0);
    return;
  }
  if (!pending) return;
  applying = local.disabled = apply.disabled = slider.disabled = $('scBack').disabled = true;
  let res;
  try {
    if ((local.checked && chosen()?.id !== pending.localMask) || sm.mesh !== source.mesh || sm.savedMasks.generation !== source.body.generation ||
        JSON.stringify(sc.dirty?changed():null) !== JSON.stringify(source.delta)) {
      throw Error(text('Netz geändert. Öffne die Vorschau erneut.','Mesh changed. Reopen the preview.'));
    }
    res = await post('',pending);
    source.remap?.commit();
    pending = null;
    clear();
    sc.undo = [];
    sc.lost = sc.dirty = false;
    loadVersion(res.version);
    await loadMesh(res.object);
    if (source.isolated && isolate(sm,true) && source.band) setBand(sm,true);
    sculptStatus(text('Neu vernetzt','Remeshed')+' · '+res.before+' → '+res.points);
  } catch (error) {
    reset();
    failed(error.message);
    sculptStatus(error.message,true);
  } finally {
    applying = local.disabled = slider.disabled = $('scBack').disabled = false;
    if (res) close();
  }
};
