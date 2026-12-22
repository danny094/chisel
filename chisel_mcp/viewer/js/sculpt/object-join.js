// SPDX-License-Identifier: AGPL-3.0-or-later
// Object Join has its own confirmation and history. No implicit voxel fallback.
import { api, hooks, ui } from '../core.js';
import { loadVersion } from '../scene.js';
import { loadMasks } from '../masks/state.js';
import { loadStrandMeshes, sm } from './mesh.js';
import { sc, sculptStatus } from './state.js';

const tr=(de,en)=>window.chiselLang==='en'?en:de;
const request=body=>api('/api/sculpt/join',{method:'POST',body:JSON.stringify(body)});
function unavailable(error) {
  if(error instanceof TypeError)return tr('Keine Bestätigung. Versionen vor erneutem Versuch prüfen.','No confirmation. Check Versions before retrying.');
  const msg=error.message;
  if(window.chiselLang==='en')return msg;
  if(/20,000/.test(msg))return 'Aktives Edit-Objekt über 20.000 Punkten. Ein eigenständiges Sculpt-Ziel wählen.';
  if(/stale|changed|out of date|reopen/i.test(msg))return 'Auswahl oder Netz geändert. Teile erneut öffnen.';
  if(/attributes|bindings|Finish Edit/i.test(msg))return 'Attribute, Schutz oder Bindungen verhindern das Verbinden.';
  if(/shape keys/i.test(msg))return 'Shape Keys verhindern das Verbinden.';
  if(/limit/i.test(msg))return 'Das Ergebnis überschreitet die Sculpt-Grenze.';
  return window.chiselT(msg);
}

function confirmJoin(target,others,plan){
  const label=others.length===1?'„'+others[0]+'“':others.length+' '+tr('Teile','parts');
  const box=document.createElement('dialog');
  box.id='scJoin';box.dataset.noi18nText='';
  box.innerHTML='<div class="scpop-title" id="scJoinTitle"></div><p></p><div class="scpop-foot"><button class="scchip"></button><button class="scchip primary"></button></div>';
  box.setAttribute('aria-labelledby','scJoinTitle');
  box.firstChild.textContent=tr('Mit „'+target+'“ verbinden?', 'Join into “'+target+'”?');
  box.querySelector('p').textContent=tr(label+(others.length===1?' wird':' werden')+' Teil von „'+target+'“. Netze und Masken bleiben erhalten. Es werden keine Punkte verschweißt.',
    'Join '+others.join(', ')+' into '+target+'. Meshes and masks are preserved. No vertices will be welded.')
    +(plan.count>plan.editLimit?tr(' Nur Sculpt. Edit unterstützt bis zu 20.000 Punkte.',' Sculpt only. Edit supports up to 20,000 vertices.'):'');
  const [cancel,ok]=box.querySelectorAll('button');
  cancel.textContent=tr('Abbrechen','Cancel');
  ok.textContent=tr('Verbinden','Join');
  return new Promise(resolve=>{
    const finish=accept=>{box.close();box.remove();resolve(accept);};
    cancel.onclick=()=>finish(false);
    ok.onclick=()=>finish(true);
    box.oncancel=e=>{e.preventDefault();finish(false);};
    box.onkeydown=e=>e.stopPropagation();
    document.body.appendChild(box);
    box.showModal();
  });
}

async function refresh(result,scope){
  if(scope!==ui.state.reference_scope)return;
  sc.marked.clear();
  await loadMasks();
  await loadStrandMeshes();
  loadVersion(result.version);
  await sm.reload(result.object);
  const step={kind:'join',key:result.key,scope,version:result.version,object:result.object};
  sc.joinRedo=result.joined?null:step;
  if(result.joined)sc.undo.push(step);
  const n=sm.savedMasks?.parts?.[sm.obj]?.masks?.length||0;
  sculptStatus(result.joined?tr('Verbunden mit „'+result.object+'“','Joined into “'+result.object+'”')+
    ' · '+result.points.toLocaleString(tr('de-DE','en-US'))+tr(' Punkte',' points')+' · '+n+
    (n===1?tr(' Maske',' mask'):tr(' Masken',' masks')):tr('Verbinden rückgängig gemacht.','Join undone.'));
}

function ready(){
  if(sc.busy||!sm.mesh||sm.draft||sc.strandMode||sm.isolation||sc.ballMode||hooks.sculptStrokeActive?.())return false;
  if(!sc.dirty)return true;
  sculptStatus(tr('Striche zuerst übernehmen oder verwerfen.','Save or discard strokes first.'),true);
  return false;
}
async function perform(fn){
  sc.busy=true;sc.onChange?.();
  try{await fn();}
  catch(err){sculptStatus(unavailable(err),true);}
  finally{sc.busy=false;sc.onChange?.();hooks.refreshTree?.();}
}

export function joinObjects(){
  const model=sm.catalog,active=sm.obj,objects=[...sc.marked];
  if(!ready()||!model||!objects.includes(active)||objects.length<2)return;
  const params={objects,active,version:model.version,scope:model.scope,
    expected:Object.fromEntries(model.parts.map(p=>[p.name,p.uid])),
    revision:sm.revision,generation:sm.savedMasks?.generation};
  return perform(async()=>{
    const plan=await request({...params,action:'preview'});
    if(!await confirmJoin(active,objects.filter(n=>n!==active),plan))return;
    if(ui.state.reference_scope!==params.scope||sm.obj!==active||sm.revision!==params.revision||
        sc.marked.size!==objects.length||objects.some(n=>!sc.marked.has(n)))throw Error('Selection changed.');
    await refresh(await request({...params,action:'apply',signature:plan.signature}),params.scope);
  });
}
hooks.swapJoin=(step,action)=>{
  if(!step||!ready()||step.scope!==ui.state.reference_scope||step.object!==sm.obj)return;
  return perform(async()=>refresh(await request({...step,action}),step.scope));
};
