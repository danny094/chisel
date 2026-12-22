// SPDX-License-Identifier: AGPL-3.0-or-later
import { graduations, numberText, pixel } from './rulermath.js';

// Paint in CSS pixels. The backing canvas alone is scaled for Retina.
const ink='#e1e3e6', mint='#83e5d0', colors={x:'#e78e7b',y:'#a0cf8d',z:'#80b6ee'};
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const font='13px system-ui,sans-serif';
export function paintDraft(canvas,w,h,axes,settings,drag,hit,en){
  const ratio=Math.min(2,window.devicePixelRatio||1);
  const W=Math.round(w*ratio),H=Math.round(h*ratio);
  if(canvas.width!==W || canvas.height!==H){canvas.width=W;canvas.height=H}
  const ctx=canvas.getContext('2d');
  ctx.setTransform(W/w,0,0,H/h,0,0);ctx.clearRect(0,0,w,h);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font=font;
  const width=s=>ctx.measureText(s).width;
  const box=(x,y,dx,dy,c)=>{ctx.fillStyle=c;ctx.fillRect(x,y,dx,dy)};
  const text=(s,x,y,c=ink)=>{ctx.fillStyle=c;ctx.fillText(s,x,y)};
  const [u,v]=axes,L=u.lo,T=v.lo;
  const stroke=(a,p,color,thick)=>{
    if(p<a.lo||p>a.hi)return;
    if(a.vertical)box(L,p-thick/2,w-L,thick,color);
    else box(p-thick/2,T,thick,h-T,color);
  };
  if(settings.rulers){
    box(0,T-30,w,30,'#25282cf7');box(0,T,44,h-T,'#25282cf7');
    box(0,T-30,44,30,'#34383d');text(settings.unit,22,T-15);
  }
  for(const a of axes){
    const layout=graduations(a,settings.unit,width,en);
    if(!layout)continue;
    canvas.dataset[a.vertical?'vertical':'horizontal']=JSON.stringify([a.key,a.zero,a.scale,layout.step,layout.spacing,layout.minor,layout.minimum]);
    const color=colors[a===u?v.key:u.key];
    for(const t of layout.ticks){
      const at=t.at,zero=t.value===0;
      if(settings.grid&&t.major)stroke(a,at,zero?color+'cd':'#97a4b525',zero?2:1);
      if(!settings.rulers)continue;
      const size=t.major?9:4,weight=zero?3:1;
      const c=zero?color:t.major?ink:'#878b92';
      if(a.vertical)box(L-size,at-weight/2,size,weight,c);
      else box(at-weight/2,T-size,weight,size,c);
      if(!t.label)continue;
      const x=a.vertical?17:at,y=a.vertical?at:T-19;
      if(zero){box(x-11,y-10,22,20,color+'60');ctx.font='bold '+font}
      if(a.vertical&&width(t.label)>31){
        ctx.save();ctx.translate(x,y);ctx.rotate(-Math.PI/2);text(t.label,0,0);ctx.restore();
      }else text(t.label,x,y);
      if(zero)ctx.font=font;
    }
  }
  if(settings.grid){
    if(v.zero>T+22&&v.zero<h)text(u.key.toUpperCase(),w-13,v.zero-11,colors[u.key]);
    if(u.zero>L+23&&u.zero<w)text(v.key.toUpperCase(),u.zero-12,T+13,colors[v.key]);
    if(u.zero>=L&&v.zero>=T)box(u.zero-2,v.zero-2,4,4,ink);
  }
  if(!settings.rulers)return;
  const tags=[];
  for(const a of axes){
    const marks=a.lines.filter((_,i)=>drag?.axis!==a || drag.index!==i);
    if(drag?.axis===a)marks.push(drag.mm);
    for(const mm of marks){
      const at=pixel(a,mm);
      if(at<a.lo||at>a.hi)continue;
      const active=hit?.key===a.key&&hit.mm===mm || drag?.axis===a&&drag.mm===mm;
      stroke(a,at,active?mint:'#83e5d0bc',active?2.5:1.5);
      // Handles sit next to the ruler, leaving numbers (especially zero) readable.
      if(a.vertical)box(L,at-3,9,6,mint);else box(at-3,T,6,9,mint);
      tags.push({a,mm,at,active});
    }
  }
  const occupied=[];
  for(const {a,mm,at,active} of tags.sort((l,r)=>Number(r.active)-Number(l.active))){
    const title=a.key.toUpperCase()+' '+numberText(mm,settings.unit,en)+' '+settings.unit;
    const len=width(title)+16;
    let x=a.vertical?L+13:clamp(at+10,L,w-len-5),y=a.vertical?clamp(at-33,T+3,h-30):T+14;
    if(occupied.some(r=>x<r.right&&x+len>r.x&&y<r.bottom&&y+26>r.y))continue;
    occupied.push({x,y,right:x+len+4,bottom:y+30});
    box(x,y,len,26,active?mint:'#123832');text(title,x+len/2,y+13,active?'#102728':mint);
  }
}
