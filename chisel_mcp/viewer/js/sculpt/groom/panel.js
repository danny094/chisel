// SPDX-License-Identifier: AGPL-3.0-or-later
import { $,hooks } from '../../core.js';
import { sm } from '../mesh.js';
import { sc } from '../state.js';
import { vp } from '../../scene.js';
import { viewportMenu } from '../../viewport-menu.js';

export const tr=(a,b)=>window.chiselLang==='en'?b:a;
export const g={radius:60,ratio:.2,tool:'plant',mode:'guide',reach:26,strength:50,fall:'soft',keep:true,
  collision:true,rows:[],counts:{},cfg:{density:120,length:85,root:.18,tip:.05,clump:55,curl:15,spread:18,angle:35,seed:42,profile:[100,75,50,25,0]}};
export const panel=$('groomPanel');
const make=(tag,text='',cls='')=>{
  const el=document.createElement(tag);el.textContent=text;el.className=cls;el.dataset.noi18nText='';return el;
};
function btn(label,run){
  const b=make('button',label,'scchip');b.type='button';b.onclick=run;return b;
}
const pop=make('div','','overlay gPop scmenu');
pop.hidden=true;vp.append(pop);
export const dismiss=()=>{const old=!pop.hidden;pop.hidden=true;return old;};
window.addEventListener('pointerdown',e=>{if(!pop.contains(e.target))dismiss();},true);
function popup(x,y){
  const r=vp.getBoundingClientRect();
  pop.hidden=false;
  pop.style.left=Math.max(4,Math.min(x-r.x,r.width-pop.offsetWidth-8))+'px';
  pop.style.top=Math.max(4,Math.min(y-r.y,r.height-pop.offsetHeight-8))+'px';
}
const fields={
  density:[tr('Dichte','Density'),' / cm²',1,500,1],length:[tr('Länge','Length'),'mm',.5,500,.5],
  root:[tr('Dicke Wurzel','Root width'),'mm',.01,3,.01],tip:[tr('Dicke Spitze','Tip width'),'mm',.001,3,.001],
  clump:[tr('Bündelung','Clump'),'%',0,100,1],curl:[tr('Locken','Curl'),'%',0,100,1],
  spread:[tr('Streuung','Spread'),'%',0,100,1],angle:[tr('Wuchswinkel','Growth angle'),'°',-75,75,1],seed:['Seed','',0,1000000,1]
};
function current(){return g.rows.find(t=>t.id===g.id&&t.mask===g.mask);}
function choose(id){
  const t=g.rows.find(t=>t.id===id);
  g.id=id;
  if(t){g.mask=t.mask;g.cfg=structuredClone(t.config);}
}
function field(el,model,key,label,unit,min,max,step){
  const line=make('label',label,'gField');
  const input=make('input');
  Object.assign(input,{type:'number',min,max,step,value:model[key]});
  input.dataset.value=key;
  input.disabled=model===g.cfg && g.tool!=='plant' && ['density','seed'].includes(key);
  input.onchange=()=>{
    if(input.checkValidity()&&input.value!=='')model[key]=Number(input.value);
    input.value=model[key];
    for(const f of panel.querySelectorAll('input[data-value="'+key+'"]'))f.value=model[key];
  };
  line.append(input,make('span',unit));el.append(line);
}
function choice(label,key,items){
  const row=make('label',label,'gField');
  const sel=make('select');sel.id='g-'+key;
  for(const [value,text] of items)sel.add(new Option(text,value));
  sel.value=g[key];
  sel.onchange=()=>{
    g[key]=key==='ratio'?+sel.value:sel.value;
    if(key==='ratio')return g.run({op:'view'});
    if(key==='mask')g.id=null;
    if(key==='tool'&&g.tool!=='plant')choose(current()?.id||g.rows.find(r=>r.mask===g.mask)?.id);
    g.refresh();
  };
  row.append(sel);panel.append(row);
}
function tick(label,k){
  const line=make('label',label,'sctoggle'),f=make('input');
  f.type='checkbox';f.id='g-'+k;f.checked=g[k];
  f.onchange=()=>{g[k]=f.checked;};
  line.append(f,make('i','','scswitch'));panel.append(line);
}
export function render(){
  if(!g.on)return;
  $('sculptUndo').disabled=g.pending||!g.undo;
  $('sculptDiscard').hidden=false;$('sculptDiscard').disabled=g.pending;
  $('sculptDone').disabled=g.pending;$('sculptDone').textContent=g.dirty?tr('Fertig','Done'):tr('Schließen','Close');
  $('sculptPartsBtn').disabled=false;
  $('sculptNetBtn').disabled=true;
  $('sculptHint').textContent=tr('Rechtsklick · Optionen   /   Rechts ziehen · Ansicht verschieben','RMB · Options   /   Right drag · Pan');
  panel.replaceChildren();
  const header=make('div',tr('Pinseleinstellungen','Brush settings'),'scsec');
  const size=make('label','','scslider'),h=make('span',tr('Größe','Size'),'scslider-head'),out=make('b',g.radius+' px','mono');
  const f=make('input');
  Object.assign(f,{type:'range',min:4,max:400,value:g.radius,id:'g-size'});
  f.oninput=()=>{g.radius=+f.value;out.textContent=g.radius+' px';};
  h.append(out);size.append(h,f);panel.append(header,size);
  choice(tr('Zielmaske','Target mask'),'mask',sm.savedMasks.parts[sm.obj].masks.map(m=>[m.id,m.name]));
  choice(tr('Werkzeug','Tool'),'tool',[['plant',tr('Setzen','Plant')],['curve',tr('Kurve','Curve')],['shape',tr('Formen','Shape')]]);
  choice(tr('Vorschau','Preview'),'ratio',[[.2,'20 %'],[.5,'50 %'],[1,'100 %']]);
  panel.append(make('span',tr('Symmetrie · Aus','Symmetry · Off'),'gField'));
  const fold=btn('Groom · '+(g.tool==='shape'?tr('Formen','Shape'):'Details')+(g.fold?' ▾':' ▴'),()=>{g.fold=!g.fold;render();});
  fold.classList.add('gAccent');panel.append(fold);
  if(!g.fold&&g.tool==='shape'){
    for(const [mode,label] of [['guide',tr('Nur Leitkurve','Guide only')],['soft',tr('Weicher Einfluss','Soft influence')],['comb',tr('Lokales Kämmen','Local comb')]]){
      const b=btn(label,()=>{g.mode=mode;render();});b.dataset.mode=mode;b.classList.toggle('gAccent',mode===g.mode);panel.append(b);
    }
    panel.append(make('div',tr('Einfluss','Influence'),'scsec'));
    if(g.mode==='soft')field(panel,g,'reach',tr('Reichweite','Range'),'mm',.1,500,.1);
    if(g.mode!=='guide'){
      field(panel,g,'strength',tr('Stärke','Strength'),'%',0,100,1);
      choice(tr('Abfall','Falloff'),'fall',[['soft',tr('Weich','Soft')],['linear','Linear']]);
    }
    tick(tr('Länge erhalten','Preserve length'),'keep');
    tick(tr('Kollision · Haut','Skin collision'),'collision');
    panel.append(make('small',tr('Nur Zielmaske · Sichtbarkeit und Sperren beachten','Target mask only · Locks and visibility respected'),'scmuted'));
    panel.append(btn(tr('Haar · Dichte / Form ›','Hair · Density / Shape ›'),()=>{g.tool='curve';render();}));
  }else if(!g.fold){
    panel.append(make('div',tr('Haar · Dichte / Form','Hair · Density / Shape'),'scsec'));
    for(const [k,v] of Object.entries(fields))field(panel,g.cfg,k,...v);
    const detail=make('details');detail.append(make('summary',tr('Profil · 0–100 %','Profile · 0–100 %'),'gField'));
    for(let i=0;i<5;i++)field(detail,g.cfg.profile,i,i*25+' %','%',0,100,1);
    panel.append(detail,make('small',tr('Größe = Fläche · Dichte = Haare pro Fläche','Size = area · Density = hairs per area'),'scmuted'));
    if(g.tool==='curve'&&current()){
      panel.append(btn(tr('Werte übernehmen','Apply settings'),()=>g.run({op:'profile',active:g.id,config:g.cfg})),
        btn(tr('Leitkurve zurücksetzen','Reset guide'),()=>g.run({op:'reset',active:g.id})));
    }
  }
  panel.append(btn(tr('Zum Pinselraster','Back to brushes'),()=>g.exit(false)));
  if(g.redo)panel.append(btn(tr('Wiederholen','Redo'),()=>g.run({op:'redo'})));
  panel.inert=!!g.pending;
}
viewportMenu(()=>g.on&&!g.pending&&sm.obj,dismiss,e=>{
  pop.replaceChildren(make('b','Groom · '+(g.id||tr('Setzen','Plant'))));
  for(const k of ['length','clump','density'])field(pop,g.cfg,k,...fields[k]);
  if(g.tool==='curve'&&current())pop.append(btn(tr('Werte übernehmen','Apply settings'),()=>g.run({op:'profile',active:g.id,config:g.cfg})));
  pop.append(btn(tr('Links öffnen ›','Open panel ›'),()=>{dismiss();g.fold=false;render();panel.scrollIntoView({block:'start'});}));
  popup(e.clientX,e.clientY);
});
hooks.groomRows=(box,m)=>{
  const rows=g.rows.filter(t=>t.mask===m.id);
  if(!rows.length)return;
  const add=(t,title,hint)=>{
    const row=make('div','','scMaskRow gTree');
    const pick=btn(title,()=>{
      if(!g.on)return g.open(m.id,t.id);
      if(!t.id)g.collapsed=g.collapsed===m.id?null:m.id;
      else {choose(t.id);g.tool='curve';}
      g.refresh();
    });
    pick.classList.toggle('gAccent',g.on&&g.id===t.id);
    pick.dataset.tuft=t.id;
    const more=btn('···',e=>{
      if(!g.on)return g.open(m.id,t.id);
      const actions=[['hidden',t.hidden?tr('Einblenden','Show'):tr('Ausblenden','Hide')],
        ['locked',t.locked?tr('Entsperren','Unlock'):tr('Sperren','Lock')],['remove',tr('Entfernen','Remove')]];
      pop.replaceChildren(make('b',title),...actions.map(([op,label])=>btn(label,()=>{
        dismiss();if(op==='remove'&&!confirm(label+' · '+title+'?'))return;
        g.run({op,active:t.id,mask:m.id,value:!t[op]});
      })));
      popup(e.clientX,e.clientY);
    });
    more.setAttribute('aria-label',title+' · '+tr('Menü','Menu'));
    row.append(pick,make('small',hint),more);box.append(row);
  };
  add({id:0,locked:rows.every(r=>r.locked),hidden:rows.every(r=>r.hidden)},(g.collapsed===m.id?'▸ ':'▾ ')+'Groom.001',String(rows.length));
  if(g.collapsed!==m.id)for(const t of rows)add(t,tr('Büschel ','Tuft ')+t.id,t.hidden?tr('Aus','Off'):t.locked?tr('Gesperrt','Locked'):(g.counts[t.id]||0)+' / '+t.count);
};
